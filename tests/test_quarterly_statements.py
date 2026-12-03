from app.earnings_tables import OUTPUT_UNITS, SCALE_FACTORS, lookup_request, source_rows
from app.quarterly_statements import statement_cells
from app.reader import cell_citations, next_quarter_outlook


def cells(text, metric="集团营业收入", *, fiscal=2031, calendar=False, unit="百万美元"):
    req = lookup_request(f"EX {fiscal}财年第一季度的{metric}是多少{unit}？", issuer="EX")
    assert req is not None and not req.groups
    return statement_cells(
        [{"number": 1, "text": text}], req, calendar, SCALE_FACTORS, OUTPUT_UNITS
    )


GROUP = """Q1 2031 Summary P&L | GAAP
$ in thousands Q1’31 Q1’30 Y/Y Q4’30 Q/Q
Revenue $21,220 $18,090 Up 17% $19,600 Up 8%"""
SEGMENT = """Q1 2031 Segment Results
$ in thousands Q1’31 Q1’30 Y/Y Q4’30 Q/Q
Data Center
Net Revenue $9,200 $7,800 Up 18% $8,400 Up 10%
Gaming
Net Revenue $4,300 $3,800 Up 13% $3,400 Up 26%"""


def test_group_and_segment_have_separate_scope_and_currency_scale():
    text = GROUP + "\n" + SEGMENT
    assert [c["amounts"] for c in cells(text)] == [["21.22"]]
    (row,) = cells(text, "Data Center 数据中心分部净营收")
    assert row["amounts"] == ["9.2"]
    assert row["context_quote"] == "Data Center"
    assert row["raw_cell"] == ["$9,200"]
    assert not cells(SEGMENT)
    assert not cells(GROUP.replace("$ in thousands", "$"))
    assert not cells(GROUP.replace("$21,220", "$21.22B"))
    assert not cells(GROUP.replace("$ in thousands", "CAD in thousands"))


def test_adjacent_partial_section_does_not_borrow_preceding_title_or_unit():
    text = (
        GROUP
        + "\nData Center\n$ in thousands Q1’31 Q1’30 Y/Y Q4’30 Q/Q\nRevenue $6,000 $5,000 Up 20% $4,000 Up 50%"
    )
    assert [c["amounts"] for c in cells(text)] == [["21.22"]]
    assert not cells(GROUP.replace("Q1 2031 Summary P&L", "Data Center Summary P&L"))
    assert not cells(GROUP.replace("Q1 2031 Summary P&L | GAAP", "Q1 2031 Summary P&L | Non-GAAP"))


def test_vertical_html_table_needs_fiscal_label_and_matching_date():
    statement = """Earnings Release FY31 Q1
For the quarter ended September 30, 2030.
PRODUCT AND SERVICE OFFERINGS REVENUE
(In millions)
Three Months Ended
September 30,
2030
2029
ExampleCloud
$3,222
$2,101"""
    (row,) = cells(statement, "ExampleCloud 单项营业收入")
    assert (row["amounts"], row["quote"]) == (["3,222"], "ExampleCloud\n$3,222\n$2,101")
    assert not cells(statement, "ExampleCloud 单项营业收入", fiscal=2030)
    assert not cells(
        statement.replace("September 30,", "December 31,", 1), "ExampleCloud 单项营业收入"
    )
    assert not cells(statement)


def test_signed_cash_flow_chooses_quarter_and_rejects_ytd():
    statement = """For the quarter ended March 31, 2031.
Reconciliation of GAAP to Non-GAAP Results
($ in millions)
Three Months Ended March 31, Nine Months Ended March 31,
2031 2030 2031 2030
Free cash flow $ (590) $ 400 $ 2,101 $ 1,340"""
    (row,) = cells(statement, "自由现金流", calendar=True)
    assert row["amounts"] == ["-590"]
    assert not cells(statement.replace("Three Months", "Nine Months"), "自由现金流", calendar=True)
    assert not cells(
        statement.replace("2031 2030 2031 2030", "2031 2030 2030 2029"), "自由现金流", calendar=True
    )


def test_explicit_fiscal_period_end_binds_operating_cash_to_quarter_only():
    sentence = "Financial results for the third quarter of fiscal year 2034, which ended on May 29, 2033."
    statement = """CONDENSED CONSOLIDATED STATEMENTS OF CASH FLOWS
(USD in millions)
Three Months Ended Nine Months Ended
May 29, 2033 May 28, 2032 May 29, 2033 May 28, 2032
Net cash provided by operating activities (92) 64 781 552"""
    question = "2034 财年第三季度经营活动产生的现金流量净额是多少？"

    def find(cover, prompt=question):
        pages = [{"number": 1, "text": cover}, {"number": 2, "text": statement}]
        return statement_cells(pages, lookup_request(prompt), False, SCALE_FACTORS, OUTPUT_UNITS)

    (cell,) = find(sentence)
    assert cell["amounts"] == ["-92"] and cell["page"] == 2
    assert any("third quarter of fiscal year 2034" in r["quote"] for r in cell_citations(cell))
    assert not find(sentence, question.replace("第三", "第二"))
    assert not find(sentence.replace("May 29", "May 28"))
    assert not find(sentence + "\n" + sentence.replace("third quarter", "second quarter"))


def test_dated_statements_bind_split_headers_and_follow_only_a_contiguous_table():
    pages = [
        {"number": 1, "text": """Q4 FY 2031 Results:
The company reported fourth quarter and fiscal year results for the period ended July 24, 2031.
CONSOLIDATED STATEMENTS OF CASH FLOWS
(In millions)
Three Months Ended    Fiscal Year Ended
July 24,
2031
July 23,
2030
July 24,
2031
July 23,
2030
Net income $2,000 $1,500 $8,000 $6,000
1"""},
        {"number": 2, "text": """Net cash provided by (used in) investing activities (64) (83) (384) 733
Net cash provided by operating activities 1,230 1,002 4,790 3,900
EXAMPLE CORPORATION
Net cash provided by operating activities 8,880 6,700 22,000 20,500
2"""},
    ]
    req = lookup_request("2031 财年第四季度投资活动现金流量净额是多少百万美元？")
    (cell,) = statement_cells(pages, req, False, SCALE_FACTORS, OUTPUT_UNITS)
    assert cell["amounts"] == ["-64"]
    refs = cell_citations(cell)
    assert refs[0]["page"] == 2
    assert refs[1]["page"] == 1
    assert refs[2] == {"page": 1, "quote": "CONSOLIDATED STATEMENTS OF CASH FLOWS"}
    req = lookup_request("2031 财年第四季度经营活动产生的现金净额是多少百万美元？")
    assert [row["amounts"] for row in statement_cells(pages, req, False, SCALE_FACTORS, OUTPUT_UNITS)] == [["1,230"]]
    assert not statement_cells([pages[1]], req, False, SCALE_FACTORS, OUTPUT_UNITS)


def test_amount_and_change_columns_keep_named_product_and_geography_separate():
    pages = [
        {"number": 1, "text": """Q4 FY 2031 Results:
For the quarter ended July 24, 2031.
REVENUE BY GEOGRAPHIC SEGMENT
(In millions, except percentages)
July 24, 2031
Three Months Ended    Fiscal Year Ended
Amount  Y/Y %  Amount  Y/Y %
Revenue:
Europe $1,200 12 % $4,900 9 %
REVENUE BY PRODUCT
(In millions, except percentages)
July 24, 2031
Three Months Ended    Fiscal Year Ended
Amount  Y/Y %  Amount  Y/Y %
Revenue:
1"""},
        {"number": 2, "text": "Sensors $778 26 % $2,259 14 %\nAmounts may not sum.\n2"},
    ]
    def amounts(question):
        req = lookup_request(f"2031 财年第四季度{question}是多少百万美元？")
        return [row["amounts"] for row in statement_cells(pages, req, False, SCALE_FACTORS, OUTPUT_UNITS)]

    assert amounts("Sensors 产品收入") == [["778"]]
    assert amounts("欧洲地区（Europe）的营收") == [["1,200"]]
    assert not amounts("欧洲地区（Sensors）的营收")
    assert not amounts("Sensors 产品收入仅限某城市")
    assert not amounts("集团营收")


def test_dated_guidance_is_evidence_of_outlook_for_next_quarter_only():
    pages = [{"number": 1, "text": """Q4 FY 2031 Results:
For the quarter ended July 24, 2031.
Q1 FY 2032 Guidance:
Revenue: $1.5 billion to $1.6 billion"""}]
    ask = "截至公告日，2032 财年第一季度的实际集团收入是多少？"
    refs = next_quarter_outlook(pages, lookup_request(ask), source_rows(pages), ask)
    assert refs[0]["quote"] == "Revenue: $1.5 billion to $1.6 billion"
    assert refs[1]["quote"] == "Q1 FY 2032 Guidance:"
    ask = ask.replace("第一", "第二")
    assert not next_quarter_outlook(pages, lookup_request(ask), source_rows(pages), ask)
