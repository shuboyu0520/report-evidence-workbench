"""Bind revenue and free cash flow to printed quarterly column headings.

Supports both statement dates and compact investor-slide fiscal headings. All
amounts use a local currency scale. A table row or a graph on its own cannot
establish company scope or the fiscal quarter.
"""

import re
from datetime import datetime
from decimal import Decimal

from .finance import numeric
from .table_lookup import FOREIGN_CURRENCY, MONTH, SCALE

DATE = re.compile(rf"({MONTH})\.?\s+(\d{{1,2}})\s*,?\s+((?:19|20)\d{{2}})\b", re.I)
MONTH_DAY = re.compile(rf"({MONTH})\.?\s+(\d{{1,2}})\b", re.I)
FISCAL = re.compile(r"\bFY\s*['’]?(\d{2}|\d{4})\s+Q([1-4])\b", re.I)
FISCAL_RESULTS = re.compile(r"^Q([1-4])\s+FY\s+(20\d{2})\s+(?:Financial )?Results\s*:?$", re.I)
TITLE = re.compile(
    r"^(First|Second|Third|Fourth) Quarter of Fiscal (?:Year )?(20\d{2}) Summary\b", re.I
)
QUARTERS = ("first", "second", "third", "fourth")
SHORT_COLUMN = re.compile(r"Q([1-4])\s*['’](\d{2})|Y/Y|Q/Q", re.I)
MONEY = r"(?:\$\s*)?\(?[−–-]?\s*\d[\d,]*(?:\.\d+)?\)?"
SCALAR = re.compile(MONEY)
GROUP_ROW = re.compile(r"(?:consolidated |total |net |GAAP )*(?:revenues?|net sales|sales)$", re.I)
GROUP_TABLE = re.compile(
    r"^(?:(?:condensed|combined|consolidated|unaudited)\s+)*(?:statements? of (?:income|operations|earnings)|income statements?)\b"
    r"|^(?:(?:Q[1-4]|(?:first|second|third|fourth) quarter)(?:\s+\d{4})?\s+)?(?:financial highlights|summary P&L)\b"
    r"|^(?:first|second|third|fourth) quarter of fiscal (?:year )?\d+ summary"
    r"|^the following table summarizes (?:our|the company's) consolidated financial results",
    re.I,
)
SPLIT_TABLE = re.compile(
    r"segment results|revenues? by |revenues? for groups of |(?:product|service).*offerings revenue|segment revenues", re.I
)
CASH_TABLE = re.compile(r"^(?:condensed )?consolidated statements? of cash flows\s*$", re.I)
PRODUCT_REVENUE = re.compile(r"^revenues? (?:for groups of similar products(?: and services)?|by product(?: category)?)\s*$", re.I)
REGIONAL_REVENUE = re.compile(r"^revenues? by (?:(?:geographic(?:al)? )?segment|geography|region)\s*$", re.I)
CASH_METRICS = {"operating_cash_flow", "investing_cash_flow"}
ENDED = re.compile(r"^(?:(?:Three|Six|Nine|Twelve) Months|Quarter|(?:Fiscal )?Years?) Ended\b", re.I)
LONG_PERIOD = re.compile(r"(?:Six|Nine|Twelve) Months Ended|Years? Ended", re.I)
AMOUNT_CHANGE = re.compile(r"Amount\s+Y/Y\s*%\s+Amount\s+Y/Y\s*%", re.I)
REVENUE_CAPTION = re.compile(
    r"^revenues?(?:\s*:| by .*)?$|(?:product|service).*offerings revenue", re.I
)
FCF_TITLE = re.compile(r"reconciliation of (?:GAAP|non.GAAP|free cash flow)", re.I)


def _table_context(prior):
    """Titles from a preceding table must not leak through its data or a new section."""
    context = []
    for line in prior:
        if len(line) < 190 and (
            GROUP_TABLE.search(line) or SPLIT_TABLE.search(line) or FCF_TITLE.search(line) or CASH_TABLE.search(line)
        ):
            context = [line]
        elif SCALE.search(line) or re.fullmatch(r"\(?unaudited\)?", line, re.I):
            continue
        else:
            context = []
    return context


def _row_values(lines, pos, width):
    raw = lines[pos]
    match = re.fullmatch(
        rf"(?P<label>[A-Za-z][A-Za-z &/.,’()–-]*?)\s+(?P<values>{MONEY}.*)", raw
    )
    if match:
        tail = re.sub(r"\b(?:Up|Down)\s+(?=\d)", "", match["values"], flags=re.I)
        pattern = MONEY + r"(?:\s*%)?"
        if re.sub(pattern, "", tail).strip():
            return "", [], ""
        return match["label"].strip(), re.findall(pattern, tail), raw
    values = []
    for nxt in lines[pos + 1 : pos + width + 2]:
        if not SCALAR.fullmatch(nxt):
            break
        values.append(nxt)
    return raw, values, "\n".join([raw, *values])


def _release(pages):
    """Pair a release's fiscal label and its stated calendar cutoff, if available."""
    ending_pattern = re.compile(
        r"(?:(?:for\s+(?:the\s+)?(?:fiscal\s+)?(?:quarter|quarterly period)|quarterly period|"
        r"(?:fourth|third|second|first) quarter[^.]{0,70}results for the period)\s+ended|"
        r"results\s+for\s+the\s+(?P<ordinal>first|second|third|fourth)\s+quarter\s+of\s+"
        r"fiscal\s+(?:year\s+)?(?P<fiscal_year>20\d{2}),?\s+(?:which\s+)?ended(?:\s+on)?)"
        r"\s+(?P<cutoff>" + DATE.pattern + ")",
        re.I,
    )
    endings = [(page["number"], hit) for page in pages[:2] for hit in ending_pattern.finditer(page["text"][:6500])]
    dates = set()
    labels = []
    for page, hit in endings:
        month, day, year = DATE.fullmatch(hit["cutoff"]).groups()
        dates.add((int(year), datetime.strptime(month[:3].title(), "%b").month, int(day)))
        if hit["ordinal"]:
            period = (int(hit["fiscal_year"]), QUARTERS.index(hit["ordinal"].lower()) + 1)
            labels.append((period, page, hit[0]))
    if len(dates) != 1:
        return None, None, []
    ending_page, ending = endings[0]
    date = dates.pop()
    for page in pages:
        for line in page["text"].splitlines():
            line = line.strip()
            if len(line) > 100:
                continue
            fy = (
                FISCAL.search(line)
                if re.search(r"earnings release|financial results", line, re.I)
                else None
            )
            title = TITLE.match(line)
            if fy:
                y = int(fy[1])
                labels.append(((y + 2000 if y < 100 else y, int(fy[2])), page["number"], line))
            elif title:
                labels.append(
                    ((int(title[2]), QUARTERS.index(title[1].lower()) + 1), page["number"], line)
                )
            elif page["number"] == pages[0]["number"] and (title := FISCAL_RESULTS.fullmatch(line)):
                labels.append(((int(title[2]), int(title[1])), page["number"], line))
    fiscal = {rec[0] for rec in labels}
    refs = [{"page": ending_page, "quote": ending[0]}]
    if len(fiscal) == 1:
        label_ref = {"page": labels[0][1], "quote": labels[0][2]}
        if label_ref not in refs:
            refs.append(label_ref)
        return date, labels[0][0], refs
    if fiscal:
        return None, None, []
    return date, None, refs


def _date_header(lines, start, end_date):
    """Return slot index and numeric-column width for the three-month band."""
    if not end_date:
        return None
    for stop in range(start, min(start + 9, len(lines))):
        header = " ".join(lines[start : stop + 1])
        last = lines[stop]
        full = list(DATE.finditer(header))
        if len(full) >= 2 and full[-1].end() == len(header):
            dates = [
                (int(m[3]), datetime.strptime(m[1][:3].title(), "%b").month, int(m[2]))
                for m in full
            ]
            width = len(dates)
            if LONG_PERIOD.search(header):
                if width % 2 or dates[: width // 2] != dates[width // 2 :]:
                    continue
                dates = dates[: width // 2]
            return (stop, dates.index(end_date), width) if dates.count(end_date) == 1 else None
        if not re.fullmatch(r"(?:(?:19|20)\d{2}\s*)+", last):
            continue
        years = [int(y) for y in last.split()]
        # A table pasted from HTML can place each year and every cell on its own line.
        while stop + 1 < len(lines) and re.fullmatch(r"(?:19|20)\d{2}", lines[stop + 1]):
            stop += 1
            years.append(int(lines[stop]))
        if len(years) < 2:
            continue
        md = {
            (datetime.strptime(m[1][:3].title(), "%b").month, int(m[2]))
            for m in MONTH_DAY.finditer(header)
        }
        if md != {end_date[1:]}:
            return None
        width = len(years)
        if LONG_PERIOD.search(header):
            if width % 2 or years[: width // 2] != years[width // 2 :]:
                return None
            years = years[: width // 2]
        return (stop, years.index(end_date[0]), width) if years.count(end_date[0]) == 1 else None
    return None


def _label(req, label, context, scope):
    section = "\n".join(context)
    if req.metric in CASH_METRICS:
        return bool(CASH_TABLE.fullmatch(section) and re.fullmatch(req.pattern, label, re.I))
    if req.revenue_scope:
        title = PRODUCT_REVENUE if req.revenue_scope == "product" else REGIONAL_REVENUE
        return bool(label.casefold() == req.revenue_line.casefold() and any(title.fullmatch(s) for s in context))
    if req.metric == "free_cash_flow":
        return label.lower() == "free cash flow" and bool(FCF_TITLE.search(section))
    if req.products:
        if scope and GROUP_ROW.fullmatch(label) and SPLIT_TABLE.search(section):
            return all(re.search(p, scope, re.I) for p in req.products)
        return all(re.search(p, label, re.I) for p in req.products) and any(
            REVENUE_CAPTION.search(s) for s in context
        )
    return (
        GROUP_ROW.fullmatch(label)
        and GROUP_TABLE.search(section)
        and not (scope or SPLIT_TABLE.search(section))
    )


def statement_cells(pages, req, calendar_year, factors, units):
    if (
        not pages
        or req.qualified
        or req.guidance
        or req.adjusted
        or req.groups
        or (req.revenue_line and not req.revenue_scope)
        or not req.quarter
        or req.metric not in {"revenue", "free_cash_flow", *CASH_METRICS}
    ):
        return []
    result = []
    cutoff, fiscal, release_refs = _release(pages)
    if cutoff and not fiscal and calendar_year:
        fiscal = (cutoff[0], (cutoff[1] - 1) // 3 + 1)
    def page_lines(page):
        lines = [s.strip() for s in page["text"].splitlines() if s.strip()]
        return lines[:-1] if lines and lines[-1] == str(page["number"]) else lines

    for page_index, page in enumerate(pages):
        lines = page_lines(page)
        for start, line in enumerate(lines):
            amount_change = False
            header_start = start
            slide = list(SHORT_COLUMN.finditer(line))
            if slide and SCALE.search(line):
                columns = [(2000 + int(m[2]), int(m[1])) if m[1] else None for m in slide]
                if columns.count((req.year, req.quarter)) != 1:
                    continue
                stop, index, width = start, columns.index((req.year, req.quarter)), len(columns)
            elif fiscal == (req.year, req.quarter) and re.match(
                r"^(?:Three Months|Quarter) Ended\b", line, re.I
            ):
                # Some tables print one as-of date above quarter/annual amount and YoY pairs.
                if (start > 0 and start + 1 < len(lines) and DATE.fullmatch(lines[start - 1])
                        and LONG_PERIOD.search(line) and AMOUNT_CHANGE.fullmatch(lines[start + 1])):
                    date_match = DATE.fullmatch(lines[start - 1])
                    if (int(date_match[3]), datetime.strptime(date_match[1][:3].title(), "%b").month,
                            int(date_match[2])) != cutoff:
                        continue
                    amount_change = True
                    header_start, stop, index, width = start - 1, start + 1, 0, 4
                else:
                    dated = _date_header(lines, start, cutoff)
                    if not dated:
                        continue
                    stop, index, width = dated
            else:
                continue
            prior = lines[max(0, header_start - 6) : header_start]
            context = _table_context(prior)
            if slide and any(re.search(r"non[- ]GAAP", s, re.I) for s in context):
                continue
            header = "\n".join(lines[header_start : stop + 1])
            unit = next(
                (
                    s
                    for s in reversed(prior + lines[start : stop + 2])
                    if SCALE.search(s) and len(s) < 190
                ),
                "",
            )
            if not unit or FOREIGN_CURRENCY.search(unit):
                continue
            scale = factors[SCALE.search(unit)[1].lower()]
            scope = ""
            dollars = "$" in unit or bool(re.search(r"\bUSD\b|U\.?S\.? dollars", unit, re.I))
            # Only carry a recognized table into the immediately following page.
            # New titles, period headings and prose still end the row scan.
            continuing = req.revenue_scope or req.metric in CASH_METRICS
            next_page = pages[page_index + 1] if page_index + 1 < len(pages) else None
            body = lines
            if (continuing and context and next_page and next_page["number"] == page["number"] + 1
                    and (amount_change or CASH_TABLE.fullmatch(context[0]))):
                body = lines + page_lines(next_page)
            for pos in range(stop + 1, min(stop + 100, len(body))):
                raw = body[pos]
                if SHORT_COLUMN.search(raw) and SCALE.search(raw):
                    break
                if (
                    ENDED.match(raw)
                    or len(raw) > 280
                    or (pos >= len(lines) and re.search(r"^(?:\(in |.*\b(?:inc\.|corporation|plc)$)|^amounts may not sum", raw, re.I))
                ):
                    break
                if (
                    pos > stop + 1
                    and (GROUP_TABLE.search(raw) or SPLIT_TABLE.search(raw) or FCF_TITLE.search(raw) or CASH_TABLE.search(raw))
                    and not re.search(r"\d", raw)
                ):
                    break
                if re.search(r"^operating income(?: \(loss\))?:?$", raw, re.I):
                    break
                if REVENUE_CAPTION.search(raw):
                    context.append(raw)
                if (
                    pos + 1 < len(body)
                    and re.fullmatch(r"[A-Za-z][A-Za-z &/-]{1,85}", raw)
                    and not REVENUE_CAPTION.fullmatch(raw)
                    and re.match(r"^(?:net )?revenues?(?:\s+\$|$)", body[pos + 1], re.I)
                ):
                    scope = raw
                # Percent-change columns have numeric cells but no currency units.
                label, values, quote = _row_values(body, pos, width)
                dollars |= any("$" in value for value in values)
                if not dollars or len(values) < width or not _label(req, label, context, scope):
                    continue
                if slide and len(values) != width:
                    continue
                if amount_change and (len(values) != width or any(("%" in value) != (i % 2 == 1) for i, value in enumerate(values))):
                    continue
                if not slide and not amount_change and (
                    any("%" in v for v in values[:width])
                    or any("%" not in v for v in values[width:])
                ):
                    continue
                value = values[index].strip()
                if "%" in value:
                    continue
                try:
                    printed = numeric(value.replace("$", "").replace(" ", "").replace("−", "-"))
                except ValueError:
                    continue
                if (
                    req.exact_amount
                    and scale * Decimal(10) ** printed.as_tuple().exponent > units[req.unit]
                ):
                    continue
                result.append(
                    dict(
                        page=next_page["number"] if pos >= len(lines) else page["number"],
                        label=label,
                        scope=req.revenue_line or scope,
                        measure_caption="Revenue" if req.revenue_scope else scope,
                        basis="",
                        year=req.year,
                        quarter=req.quarter,
                        column=index + 1,
                        raw_cell=[value],
                        amounts=[f"{printed * scale / units[req.unit]:,f}"],
                        unit=req.unit,
                        quote=quote,
                        header=header,
                        context_quote=scope or (context[0] if context else ""),
                        unit_quote=unit if unit not in header.splitlines() else "",
                        priority=3,
                        basis_evidence=[] if slide else release_refs,
                        evidence_page=page["number"],
                    )
                )
    return result
