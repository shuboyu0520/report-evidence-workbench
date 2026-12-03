"""Structured explanations for SplitAgent using a server-configured model."""

import asyncio
import json
import os
import re

import httpx

from .reader import select_json

MODEL_DEADLINE_SECONDS = 25
MAX_RESPONSE_BYTES = 256 * 1024


class SplitModelError(ValueError):
    """A model error whose message is safe to return to the client."""


def split_model_info(config):
    external_url = os.getenv("SPLIT_MODEL_BASE_URL", "").strip()
    external_model = os.getenv("SPLIT_MODEL_NAME", "").strip()
    if external_url or external_model:
        return {"engine": "external", "model": external_model or None}
    model = config.get("model") or None
    return {"engine": "ollama" if model else "rules", "model": model}


def chat_endpoint(base_url):
    try:
        url = httpx.URL(base_url)
    except httpx.InvalidURL:
        raise SplitModelError("分账模型地址无效。") from None
    local_http = url.scheme == "http" and url.host in {"localhost", "127.0.0.1", "::1"}
    if not url.host or not (url.scheme == "https" or local_http) or any(
        (url.userinfo, url.query, url.fragment)
    ):
        raise SplitModelError("分账模型地址须使用 HTTPS 或本机 HTTP。")
    path = url.path.rstrip("/")
    if not path.endswith("/chat/completions"):
        path += "/chat/completions"
    return url.copy_with(path=path)


async def external_json(base_url, model, system, payload, *, api_key=""):
    endpoint = chat_endpoint(base_url)
    key = api_key.strip()
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    request = {
        "model": model,
        "stream": False,
        "messages": [
            {"role": "system", "content": system + "\n只输出 JSON 对象。"},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
    }
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(40, connect=5), follow_redirects=False
    ) as client:
        async with client.stream("POST", endpoint, json=request, headers=headers) as response:
            response.raise_for_status()
            body = bytearray()
            async for chunk in response.aiter_bytes():
                if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                    raise ValueError("Model response exceeds the limit.")
                body.extend(chunk)
        content = json.loads(body)["choices"][0]["message"]["content"]
    if not isinstance(content, str) or len(content) > 25_000:
        raise ValueError("Invalid model response.")
    block = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", content, re.I | re.S)
    return json.loads(block[1] if block else content)


async def select_split_json(config, system, payload):
    model = split_model_info(config)
    if model["engine"] == "rules":
        raise SplitModelError("当前未配置分账分析模型。")
    try:
        async with asyncio.timeout(MODEL_DEADLINE_SECONDS):
            if model["engine"] == "external":
                base_url = os.getenv("SPLIT_MODEL_BASE_URL", "").strip()
                if not base_url or not model["model"]:
                    raise SplitModelError("分账模型服务地址和模型名称需要同时配置。")
                data = await external_json(
                    base_url, model["model"], system, payload,
                    api_key=os.getenv("SPLIT_MODEL_API_KEY", ""),
                )
            else:
                data = await select_json(config, system, payload, [])
        if not isinstance(data, dict) or not data:
            raise ValueError("Expected a JSON object.")
        return data
    except SplitModelError:
        raise
    except (TimeoutError, httpx.HTTPError, httpx.InvalidURL, ValueError, KeyError, TypeError, IndexError):
        raise SplitModelError("模型分析暂时不可用，可以先查看已核对的账单。") from None
