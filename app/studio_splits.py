"""Validated allocation and Chinese expense parsing for an account's member roster."""

import re
import unicodedata
from datetime import date as CalendarDate
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, StrictInt, field_validator

MEMBERS = {11: "小林", 12: "小周", 13: "小陈"}
Mode = Literal["", "equal", "percentage", "ratio", "exact", "items"]


class BillExchange(BaseModel):
    currency: Literal["AUD", "CNY", "USD"]
    rate: str = Field(pattern=r"^[0-9]{1,6}(\.[0-9]{1,8})?$")
    source: Literal["manual", "frankfurter"] = "manual"
    date: CalendarDate | None = None


class BillReceipt(BaseModel):
    source: str = Field(default="", max_length=300)
    amount: str = Field(default="", max_length=14)
    currency: Literal["", "AUD", "CNY", "USD"] = ""
    image: str = Field(default="", max_length=100_000, pattern=r"^(data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2})?$")


class BillItem(BaseModel):
    description: str = Field(max_length=100)
    amount: str = Field(max_length=14)
    people: list[StrictInt]


def valid_expense_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        return False
    try:
        CalendarDate.fromisoformat(value)
    except ValueError:
        return False
    return True


class DraftFields(BaseModel):
    description: str = Field(default="", max_length=100)
    amount: str = Field(default="", max_length=14)
    currency: Literal["AUD", "CNY", "USD", ""] = ""
    payer: StrictInt | None = None
    people: list[StrictInt] = Field(default_factory=list)
    split_mode: Mode = "equal"
    split_values: dict[str, str] = Field(default_factory=dict)
    items: list[BillItem] | None = Field(default=None, max_length=200)
    fx: BillExchange | None = None
    receipt: BillReceipt | None = None
    expense_date: str | None = None

    @field_validator("expense_date")
    @classmethod
    def check_expense_date(cls, value):
        if value is not None and not valid_expense_date(value):
            raise ValueError("消费日期须为有效的 YYYY-MM-DD。")
        return value


def hundredths(value):
    parts = re.fullmatch(r"([0-9]{1,8})(?:\.([0-9]{1,2}))?", value)
    if not parts:
        raise HTTPException(422, "请填写非负数，最多两位小数。")
    return int(parts[1]) * 100 + int((parts[2] or "").ljust(2, "0"))


def item_breakdown(data, ids, total):
    if not data.items or data.split_values:
        raise HTTPException(422, "请填写小票明细，逐项分摊无需填写整单份额。")
    amounts = {}
    lines = []
    for index, item in enumerate(data.items, start=1):
        people = sorted(item.people)
        if not item.description.strip() or not people or len(set(people)) != len(people):
            raise HTTPException(422, f"请核对第 {index} 项的名称和参与人。")
        negative = item.amount.startswith("-")
        value = hundredths(item.amount.removeprefix("-"))
        line = allocate(value, people, [1] * len(people))
        if negative:
            line["cents"] = -value
        for share in line["shares"]:
            if negative:
                share["cents"] *= -1
            uid = share["id"]
            amounts[uid] = amounts.get(uid, 0) + share["cents"]
        lines.append(line)
    if sum(amounts.values()) != total:
        raise HTTPException(422, "明细合计须等于实付金额，请核对遗漏的商品、税费或折扣。")
    if set(ids) != amounts.keys():
        raise HTTPException(422, "明细参与人与账单名单不一致。")
    weights = [amounts[uid] for uid in ids]
    if min(weights) < 0:
        raise HTTPException(422, "折扣超过了成员的消费金额，请核对折扣的分摊人。")
    return lines, weights


def split_quote(data: DraftFields, members=MEMBERS):
    if not data.description.strip() or not data.currency or data.payer not in members:
        raise HTTPException(422, "请核对费用说明、付款人和币种。")
    ids = sorted(data.people)
    if not ids or len(set(ids)) != len(ids) or set(ids) - members.keys():
        raise HTTPException(422, "请选择不同的小组成员参与分摊。")
    total = hundredths(data.amount)
    if not total:
        raise HTTPException(422, "账单总金额必须大于零。")
    if not data.split_mode:
        raise HTTPException(422, "请选择分摊方式，并核对每人的份额。")
    lines = None
    if data.split_mode != "items" and data.items:
        raise HTTPException(422, "请使用逐项分摊或清空明细。")
    if data.split_mode == "items":
        lines, weights = item_breakdown(data, ids, total)
    elif data.split_mode == "equal":
        if data.split_values:
            raise HTTPException(422, "均分无需填写指定份额。")
        weights = [1] * len(ids)
    else:
        if set(data.split_values) != {str(i) for i in ids}:
            raise HTTPException(422, "请为每位参与人填写分摊值。")
        values = [data.split_values[str(i)] for i in ids]
        if data.split_mode == "ratio":
            if any(not re.fullmatch(r"[1-9][0-9]{0,5}", v) for v in values):
                raise HTTPException(422, "份数应为 1 至 999999 的整数。")
            weights = [int(v) for v in values]
        else:
            weights = [hundredths(v) for v in values]
            if data.split_mode == "exact" and sum(weights) != total:
                raise HTTPException(422, "指定金额的合计必须等于账单总额。")
            if data.split_mode == "percentage" and sum(weights) != 10000:
                raise HTTPException(422, "百分比合计必须为 100%。")
    result = allocate(total, ids, weights)
    if lines is not None:
        result["itemShares"] = lines
    if data.fx:
        if data.fx.currency == data.currency:
            raise HTTPException(422, "请选择与票面不同的结算币种。")
        whole, _, fraction = data.fx.rate.partition(".")
        scale = 10 ** len(fraction)
        converted = (2 * total * int(whole + fraction) + scale) // (2 * scale)
        if not 0 < converted <= 9_999_999_999:
            raise HTTPException(422, "汇率或换算后的总额超出范围。")
        if data.fx.source == "frankfurter" and not data.fx.date:
            raise HTTPException(422, "参考汇率缺少报价日期。")
        result["settlement"] = {"currency": data.fx.currency, **allocate(converted, ids, weights)}
    return result


def allocate(total, ids, weights):
    denominator = sum(weights)
    pieces = [divmod(total * weight, denominator) for weight in weights]
    shares = [base for base, _ in pieces]
    # IDs are sorted first, so equal remainders have a deterministic tie-break.
    order = sorted(range(len(ids)), key=lambda i: -pieces[i][1])
    for i in order[: total - sum(shares)]:
        shares[i] += 1
    return {
        "cents": total,
        "shares": [{"id": uid, "cents": v} for uid, v in zip(ids, shares, strict=True)],
    }


TOKEN = r"[\ue000-\uf8ff]"
NAME = rf"(?:{TOKEN}|[小阿老][\u3400-\u9fff])"
NUMBER = r"[0-9]+(?:\.[0-9]+)?"
UNIT = r"元人民币|人民币|澳元|澳币|美元|美金|元|AUD|USD|CNY|RMB"
ASSIGN = r"(?:各自|各)?\s*(?:承担|负担|分担|应付|分摊|占比?|算|为|出|付|分得)?\s*[:：]?\s*"
PAIR = re.compile(rf"({NAME}){ASSIGN}({NUMBER})\s*(%|份|{UNIT})?", re.I)
UNEVEN = re.compile(
    r"不均[分摊]|不平[摊分均]|非均[分摊]|不一样|不[按是]均[分摊]|按(?:照)?比例|按份|份额|配比|[一二三四六七八九五]{2}开|按金额|按人数以外|指定金额|分别承担|百分[比率]|按占比|承担\s*\d|[0-9]\s*[%份]|[0-9]\s*:\s*[0-9]"
)
PAYER = re.compile(
    rf"({NAME})\s*(?:先|已)?(?:垫付?|支付|付|买单|结账)(?:了|款)?\s*(?=(?:{NUMBER}|澳元|美元|人民币|AUD|USD|CNY|RMB|[¥$]))",
    re.I,
)
TOTAL = re.compile(
    rf"(?:总(?:额|共|计)|合计|共计|一共|共花|付款|支付|付了|垫付了?|垫了|花了)\s*(?:AUD|USD|CNY|RMB|A\$|US\$|¥|人民币|澳元|美元)?\s*({NUMBER})(?![\d.%份:])",
    re.I,
)


def _tag_members(raw, members):
    """Remove names (including embedded prices/punctuation) from the money grammar."""
    by_name, by_token = {}, {}
    for uid, raw_name in members.items():
        name = unicodedata.normalize("NFKC", raw_name).strip().lower()
        if not name:
            continue
        if name in by_name:
            by_name[name] = "�"
            continue
        token = chr(0xE000 + len(by_name)) if len(by_name) < 6400 else "�"
        by_name[name] = token
        if token != "�":
            by_token[token] = uid
    patterns = []
    for name in sorted(by_name, key=len, reverse=True):
        prefix = r"(?<![a-z0-9_])" if re.match(r"[a-z0-9_]", name) else ""
        suffix = r"(?![a-z_])" if re.search(r"[a-z0-9_]$", name) else ""
        patterns.append(prefix + re.escape(name) + suffix)
    clean = re.sub(TOKEN, "�", unicodedata.normalize("NFKC", raw))
    if patterns:
        def replace(match):
            name, left, right = match[0], clean[:match.start()], clean[match.end():]
            if (re.match(r"[\u3400-\u9fff]", name) and re.search(r"[\u3400-\u9fff]$", left)
                    and not re.search(r"[和与及跟给由为替帮仅让向是人有上加请找同的了]$", left)):
                return "�"
            if (re.search(r"[\u3400-\u9fff]$", name) and re.match(r"[\u3400-\u9fff]", right)
                    and not re.match(r"(?:[和与及跟先来已替帮为把向给在共各按分付垫占出也应买结平均的不两二三四五六七八九十人]|支付|承担|负担|一起|一人|一份|参加|参与)", right)):
                return "�"
            return by_name.get(name.lower(), "�")
        clean = re.sub("|".join(patterns), replace, clean, flags=re.I)
    return clean, by_token


def _mentioned(text, by_token):
    return list(dict.fromkeys(by_token[token] for token in re.findall(TOKEN, text)))


def grounded_people(text, members=MEMBERS):
    tagged, by_token = _tag_members(text, members)
    return _mentioned(tagged, by_token)


WHOLE = re.compile(r"全组|全员|全部成员|所有人|所有成员|大家")
COUNT = re.compile(r"([一二两三四五六七八九十]+|\d+)\s*个?人")


def _count(text):
    match = COUNT.search(text)
    if not match:
        return None
    number = match[1].replace("两", "二")
    if number.isdigit():
        return int(number)
    chars = "一二三四五六七八九"
    parts = number.split("十")
    if len(parts) == 1 and len(number) == 1:
        return chars.index(number) + 1
    if len(parts) == 2 and all(len(part) <= 1 for part in parts):
        tens = chars.index(parts[0]) + 1 if parts[0] else 1
        units = chars.index(parts[1]) + 1 if parts[1] else 0
        return 10 * tens + units
    return -1


def group_people(text, members=MEMBERS):
    tagged, _ = _tag_members(text, members)
    if WHOLE.search(tagged) or _count(tagged) == len(members):
        return list(members)
    return []


def _unsafe_list(text):
    side = r"[\u3400-\u9fffA-Za-z�]+"
    joiner = r"\s*(?:、|和|与|及|跟|\+)\s*"
    return re.search(rf"{TOKEN}{joiner}{side}|{side}{joiner}{TOKEN}", text)


def _share_clause(text, marker):
    clauses = [s.strip() for s in re.split(r"[,。;!！]", text)]
    end = next((i for i, clause in enumerate(clauses) if marker.search(clause)), None)
    if end is None:
        return ""
    start = end
    while start and re.fullmatch(rf"(?:{TOKEN}|[A-Za-z\u3400-\u9fff]{{1,10}})", clauses[start-1]):
        start -= 1
    return "、".join(clauses[start:end+1])


def _valid_equal_names(scope):
    group = re.split(r"均[分摊]|平[摊分]|各一半|一起分", scope, maxsplit=1)[0].strip()
    group = re.sub(COUNT.pattern + r"\s*$", "", group)
    group = re.sub(r"(?:一起|共同|各自|平均|两人各)?\s*$", "", group).strip()
    return not group or bool(re.fullmatch(rf"{TOKEN}(?:\s*(?:、|,|和|与|及|跟|\+)\s*{TOKEN})*", group))


PROXY = re.compile(rf"({NAME}|[A-Za-z]+|[\u3400-\u9fff]{{1,4}})\s*[替帮为](?={NAME}|[A-Za-z])")


def normalize_bill(raw):
    """Only strip commas when the whole numeric token is correctly grouped."""
    text = unicodedata.normalize("NFKC", raw).strip()

    def grouped(match):
        token = match[0]
        return (
            token.replace(",", "")
            if re.fullmatch(r"\d{1,3}(?:,\d{3})+(?:\.\d+)?", token)
            else token
        )

    return re.sub(r"\d+(?:,\d+)+(?:\.\d+)?", grouped, text)


def clarification_reason(text, members=MEMBERS):
    text, by_token = _tag_members(text, members)
    if len(TOTAL.findall(text)) > 1:
        return "识别到多个支付金额，请每次只描述一笔支出。"
    if re.search(r"\d\s*[,，]\s*\d|\d\s*(?:[十百千万亿]|[kKmM](?![a-zA-Z]))", text):
        return "请用完整数字填写金额，例如 12,000 或 12000。"
    if re.search(r"分(?:成)?[两二2]笔|分开记|退款|退还|返现|[-−]\s*\d|不是.*付|没(?:有)?付", text):
        return "请单独填写一笔已支付的正金额支出。"
    if re.search(
        r"不参加|不参与|不[承分]担|不算|不含|除[了去外]|排除|不摊|待定|未定|还没定|没说|尚未确定|改[为成]|或者|还是",
        text,
    ):
        return "这笔费用的参与人或份额需要核对，请写出最终参加的成员和分摊值。"
    sharing = re.split(r"[,。;!]", text)
    for clause in sharing:
        if re.search(
            r"均[摊分]|平[摊分]|各一半|承担|分[摊担]|按份|按比例|占\s*\d|\d\s*[%份]|另有|也一起|加上", clause
        ):
            names = re.findall(NAME, clause)
            if any(
                n not in by_token and n not in {"小组", "小计", "小数", "小票", "小吃"}
                for n in names
            ):
                return "分摊名单包含暂未识别的成员，请核对实际参与人。"
            if ("�" in clause or
                    re.search(r"均[摊分]|平[摊分]|各一半|\d+\s*:\s*\d+", clause) and _unsafe_list(clause)):
                return "分摊名单包含暂未识别的成员，请核对实际参与人。"
    return ""


_UNITS = {
    "AUD": ("AUD", "A$", "AU$", "澳元", "澳币"),
    "CNY": ("CNY", "RMB", "CN¥", "人民币", "元"),
    "USD": ("USD", "US$", "美元", "美金"),
}
_CODES = {alias: code for code, aliases in _UNITS.items() for alias in aliases}
_KNOWN = re.compile(r"(?<![a-z])(?:AUD|USD|CNY|RMB)(?![a-z])|AU?\$|US\$|CN¥|澳[元币]|美[元金]|人民币|(?<=\d)\s*元", re.I)
_FOREIGN = re.compile(r"(?<![a-z])(?:JPY|EUR|HKD|GBP|KRW|SGD|NZD|CAD)(?![a-z])|HK\$|JP¥|€|£|港[元币]|日[元币圓圆]|欧元|歐元|英镑|韓元|韩元|新西兰元|新加坡元|加元", re.I)
_RATE_UNIT = r"AUD|CNY|RMB|USD|澳元|澳币|美元|美金|人民币"
_RATE_CLAUSE = re.compile(
    rf"(?:按\s*|汇率\s*[:：]?\s*)1\s*({_RATE_UNIT})\s*(?:兑(?:换)?|=|等于)\s*"
    rf"(\d{{1,6}}(?:\.\d{{1,8}})?)\s*({_RATE_UNIT})\s*(?:结算)?(?=\s*[,，。;；]|\s*$)", re.I
)


def currency_evidence(text):
    """Return the evidenced currency, review prompt, and whether the amount also needs re-entry."""
    if foreign := _FOREIGN.search(text):
        return "", f"原币 {foreign[0]} 暂不支持。请保留原票，手动填写已核实的 AUD、CNY 或 USD 等值金额。", True
    codes = {_CODES[match[0].strip().upper()] for match in _KNOWN.finditer(text)}
    code = next(iter(codes), "")
    symbols = re.sub(r"AU?\$|US\$|CN¥", "", text, flags=re.I)
    yen, dollar = "¥" in symbols, "$" in symbols
    if len(codes) > 1 or yen and dollar or yen and code not in ("", "CNY") or dollar and code == "CNY":
        return "", "原始金额出现不同币种。请核对单笔的票面币种与金额，或将费用分别录入。", True
    if not code and (yen or dollar):
        return "", f"单凭 {'¥' if yen else '$'} 无法确认币种。请对照原票选择票面币种。", False
    return code, "", False


def explicit_exchange(text):
    match = _RATE_CLAUSE.search(text)
    if not match or not any(digit in "123456789" for digit in match[2]):
        return text, None
    bill = text[:match.start()] + text[match.end():]
    source, target = _CODES[match[1].upper()], _CODES[match[3].upper()]
    if source == target or currency_evidence(bill)[0] != source:
        return text, None
    return bill, BillExchange(currency=target, rate=match[2], source="manual")


def extract_bill_fields(text, members=MEMBERS):
    text, by_token = _tag_members(text, members)
    clauses = re.split(r"[,。;!]", text)
    totals = [m[1] for s in clauses for m in TOTAL.finditer(s)]
    if not totals:
        # A standalone “房租 120 元” heading is common; assignment clauses never supply the total.
        heading = re.search(rf"({NUMBER})\s*(?:{UNIT})", clauses[0], re.I)
        if heading and not PAIR.search(PAYER.sub("付款 ", clauses[0])):
            totals = [heading[1]]
    unit, _, unsafe = currency_evidence(text)
    payers = {m[1] for m in PAYER.finditer(text)}
    proxy = PROXY.search(text)
    if proxy:
        payers = {proxy[1]}
    if not payers:
        payers = set(re.findall(rf"({NAME})\s*(?:先|已)?(?:垫付|买单|结账)", text))
    label = re.search(
        r"晚[餐饭]|午[餐饭]|早[餐饭]|打车|车费|超市|食材|咖啡|住宿|房租|门票|电影|停车|奶茶|酒店|民宿|水电[费]?|聚餐|机票|水果|披萨",
        text,
    )
    equal = re.compile(r"均[分摊]|平[摊分]|各一半|一起分")
    people = []
    if equal.search(text):
        equal_clause = _share_clause(text, equal)
        target = re.search(r"(?:只给|仅给|给|仅由|由|仅|替)(.+?)(?:均[摊分]|平[摊分]|各一半)", equal_clause)
        scope = target[1] if target else equal_clause
        count = _count(equal_clause)
        ids = _mentioned(scope, by_token)
        if not ids and proxy and count is not None:
            ids = _mentioned(text[proxy.end():], by_token)
        if not ids and re.fullmatch(r"\s*均[摊分]\s*", equal_clause):
            mentions = _mentioned(text, by_token)
            if len(mentions) == len(members):
                ids = mentions
        if not _unsafe_list(scope):
            if WHOLE.search(scope) or not ids and count == len(members) and _valid_equal_names(scope):
                people = list(members)
            elif (count is None or count == len(ids)) and _valid_equal_names(scope):
                people = ids
    return DraftFields(
        description=label[0] if label else "",
        people=people,
        amount=totals[0] if len(totals) == 1 and not unsafe else "",
        currency=unit,
        payer=by_token.get(payers.pop()) if len(payers) == 1 else None,
    )


def source_split(text, members=MEMBERS):
    """Read explicitly assigned amounts, percentages or parts. Never invent missing values."""
    text, by_token = _tag_members(text, members)
    # A payer prefix gives the transaction total, not an amount assigned to that person.
    spoken = re.sub(
        rf"({NAME})\s*(?:先|已)?(?:垫付?|支付|付)了?\s*(?=(?:{NUMBER}|AUD|USD|CNY))", "付款 ", text
    )
    pairs = list(PAIR.finditer(spoken))
    if not UNEVEN.search(text) and not pairs:
        return None
    vectors = list(re.finditer(r"(?<![\d.])(\d+(?:\s*:\s*\d+){1,})(?![\d.])", spoken))
    if len(vectors) > 1:
        return "", [], {}
    vector = vectors[0] if vectors else None
    if vector:
        pairs = [m for m in pairs if m.start(2) != vector.start()]
        if pairs or "%" in spoken:
            return "", [], {}
    if "%" in spoken or "百分比" in spoken or "按占比" in spoken:
        mode = "percentage"
    elif vector or re.search(r"份数|按份|\d\s*份|按(?:照)?比例", spoken):
        mode = "ratio"
    elif pairs or re.search(r"指定金额|按金额", spoken):
        mode = "exact"
    else:
        mode = ""
    expected = re.compile(
        {"exact": rf"(?:{UNIT})?", "percentage": "%", "ratio": "份?"}.get(mode, r"(?!)"), re.I
    )
    ids, values = [], {}
    # Look for any unrecognised names explicitly associated with a value.
    for item in pairs:
        uid = by_token.get(item[1])
        if not uid or uid in ids or not expected.fullmatch(item[3] or ""):
            return mode, [], {}
        ids.append(uid)
        values[str(uid)] = item[2]
    if vector and not pairs:
        member_list = rf"{NAME}(?:\s*(?:、|和|与|及|跟|,|\+)\s*{NAME})+"
        before = re.search(
            rf"({member_list})\s*(?:(?:两|三|二)人)?\s*(?:按(?:照)?|以)?\s*(?:比例|份数)?\s*(?:为)?\s*$",
            spoken[: vector.start()],
        )
        after = re.match(
            rf"\s*(?:的?比例)?\s*[,，]?\s*(?:分别)?(?:由|给)?\s*({member_list})",
            spoken[vector.end() :],
        )
        match = before or after
        ordered = re.findall(NAME, match[1]) if match else []
        vector_clause = _share_clause(text, re.compile(r"\d+(?:\s*:\s*\d+)+"))
        if not _unsafe_list(vector_clause) and all(n in by_token for n in ordered) and len(set(ordered)) == len(ordered):
            ids = [by_token[n] for n in ordered]
            parts = re.split(r"\s*:\s*", vector[1])
            if len(ids) == len(parts):
                values = {str(uid): part for uid, part in zip(ids, parts, strict=True)}
    split_clauses = [s for s in re.split(r"[,。;!]", spoken) if s and not TOTAL.search(s)]
    beneficiaries = {uid for s in split_clauses for uid in _mentioned(s, by_token)}
    count = _count(spoken)
    if WHOLE.search(spoken) or count == len(members):
        beneficiaries.update(members)
    missing = beneficiaries - set(ids)
    if missing:
        ids.extend(sorted(missing))
    residue = PAIR.sub(" ", spoken)
    unassigned_amount = any(
        re.fullmatch(rf"\s*[\u3400-\u9fffA-Za-z�]+\s*{NUMBER}\s*(?:{UNIT})\s*", clause, re.I)
        for clause in re.split(r"[,、。;]", residue)[1:]
    )
    if re.search(r"\d\s*(?:%|份)|(?:承担|负担|应[付出]|占比?)\s*\d", residue) or pairs and unassigned_amount:
        return "", [], {}
    if count is not None and count != len(ids) or re.search(r"待定|不清楚|没说|不确定|未确定|没确定|组外|剩[下余]", spoken):
        values = {}
    return mode, ids, values
