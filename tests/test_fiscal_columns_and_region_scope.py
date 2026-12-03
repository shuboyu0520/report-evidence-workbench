import pytest

from app.earnings_tables import OUTPUT_UNITS, SCALE_FACTORS, lookup_request, resolve_sources
from app.quarterly_statements import statement_cells


def table(header, money):
    return [{"number": 2, "text": f"Second Quarter 2026 and 2027 Results\nFinancial Highlights\n(in millions)\n{header}\nRevenue {money}"}]


@pytest.mark.parametrize(("header", "money", "column"), [
    ("Q2 FY27 Q2 FY26 % Change", "$4,190 $2,719 54%", 1),
    ("Q2 FY26 Q2 FY27 % Change", "$2,719 $4,190 54%", 2),
])
def test_explicit_fiscal_headers_override_full_years_in_prose(header, money, column):
    pages = table(header, money)
    for year, expected, index in [(2027, "4,190", column), (2026, "2,719", 3 - column)]:
        req = lookup_request(f"{year} 财年第二季度的集团营收是多少？")
        (cell,) = resolve_sources(pages, req)
        assert (cell['amounts'], cell['column']) == ([expected], index)
        assert header in cell['header']
    assert not resolve_sources(pages, lookup_request("2027 财年第一季度集团营收是多少？"))


def test_incomplete_fiscal_header_cannot_borrow_an_unlabelled_column_from_prose():
    pages = table('Q2 FY27 % Change', '$4,190 $2,719 54%')
    assert not resolve_sources(pages, lookup_request('2027 财年第二季度集团营收是多少？'))


@pytest.mark.parametrize('scope', ['加拿大', '在巴西的', '北岸群岛市场的'])
def test_undisclosed_geography_cannot_take_group_revenue(scope):
    pages = table('Q2 2027 Q2 2026 % Change', '$4,190 $2,719 54%')
    question = f'这份公告单独列出了 Northstar 2027 财年第二季度{scope}营收的金额吗？'
    req = lookup_request(question, issuer='Northstar')
    assert not resolve_sources(pages, req)
    assert not statement_cells(pages, req, False, SCALE_FACTORS, OUTPUT_UNITS)


def test_available_geographic_row_requires_the_right_country_and_section():
    text = '''Q4 FY 2031 Results:
For the quarter ended July 24, 2031.
REVENUE BY GEOGRAPHIC SEGMENT
(In millions, except percentages)
July 24, 2031
Three Months Ended    Fiscal Year Ended
Amount  Y/Y %  Amount  Y/Y %
Revenue:
Canada $212 17 % $811 9 %
Brazil $54 20 % $100 5 %'''
    for region, value in [('加拿大', '212'), ('来自加拿大地区的', '212'), ('巴西', '54')]:
        req = lookup_request(f'这份公告单独列出了 Northstar 2031 财年第四季度{region}营收的金额吗？', issuer='Northstar')
        result = statement_cells([{'number': 1, 'text': text}], req, False, SCALE_FACTORS, OUTPUT_UNITS)
        assert [cell['amounts'] for cell in result] == [[value]]
        wrong = text.replace('REVENUE BY GEOGRAPHIC SEGMENT', 'REVENUE BY PRODUCT')
        assert not statement_cells([{'number': 1, 'text': wrong}], req, False, SCALE_FACTORS, OUTPUT_UNITS)
