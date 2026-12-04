import {strict as assert} from 'node:assert';
import test from 'node:test';
import {findDisclosurePassages} from '../docs/studio/financial-retrieval.mjs';

test('government holdings question distinguishes investment table from general references', () => {
  const question = '投资附注是否单列政府债券持仓？若有，其账面金额是多少？';
  const result = findDisclosurePassages([
    ['Government policy can affect operations.', 'Payments to government agencies.'],
    ['Fair Value', 'U.S. government securities    4,120    3,159', 'Corporate securities'],
  ], question);
  assert.equal(result.verification, 'matching_excerpt');
  assert.deepEqual(result.citations.map(c=>c.page), [2]);
  assert.match(result.citations[0].quote,/U.S. government securities/);
  assert.doesNotMatch(result.answer,/3,159|4,120/);
  assert.deepEqual(findDisclosurePassages([['Government policy and political risk']],question).citations,[]);
});

test('bond interest needs bond and income evidence in the same passage', () => {
  const question = '投资附注是否单列债券利息收入？';
  const report = [
    ['Interest income from loans', 'Interest paid on deposits'],
    ['Corporate bonds', 'Interest income from these investments is included in investment income.'],
  ];
  assert.deepEqual(findDisclosurePassages(report,question).citations.map(c=>c.page),[2]);
  assert.equal(findDisclosurePassages([report[0]],question).verification,'insufficient_evidence');
});

test('payment services question finds English disclosure without guessing amounts', () => {
  const question = '财报是否单列支付服务收入？若有，在哪个业务分部或附注披露？';
  const report = [['Payment due in fiscal 2025', 'Total revenue was 9,000'],
    ['Merchant acquiring services', 'We recognise processing fees as revenue.']];
  const result = findDisclosurePassages(report,question);
  assert.deepEqual(result.citations.map(c=>c.page),[2]);
  assert.equal(findDisclosurePassages(report,'营业收入是多少？'),null);
  assert.equal(findDisclosurePassages([report[0]],question).verification,'insufficient_evidence');
});

test('a long PDF line keeps the search term in the exported excerpt', () => {
  const line='extra text '.repeat(200)+'Treasury securities classified as available for sale';
  const result=findDisclosurePassages([[line]],'政府债券持仓和账面金额？');
  assert.match(result.citations[0].quote,/Treasury securities/);
  assert.ok(result.citations[0].quote.length<850);
});

test('amount question prefers the holdings table over commentary about collateral', () => {
  const r=findDisclosurePassages([
    ['We lend government securities with a fair value set at the start of the transaction.'],
    ['Amortized cost and fair value of investments', 'U.S. government securities $ 18 $ 15', 'Corporate securities $ 23 $ 20'],
  ], '政府债券持仓和账面金额？');
  assert.equal(r.citations[0].page,2);
  assert.equal(r.verification,'matching_excerpt');
});

test('segment headings lead to the revenue note without promoting promotional language', () => {
  const r=findDisclosurePassages([
    ['Our payment processing services are subject to competitive fees.'],
    ['Merchant solutions for small businesses', 'Ask for a quote today'],
    ['NOTE 9 — REVENUES', 'Revenue by reportable segment', 'Year ended December 31, 2023',
      'Merchant Solutions    Issuer Solutions', 'Domestic $ 121 $ 97', 'International $ 44 $ 32'],
  ], '财报是否单列支付服务收入？');
  assert.equal(r.citations[0].page,3);
  assert.ok(!r.citations.some(c=>c.page===2));
  assert.match(r.citations[0].quote,/Merchant Solutions/);
  assert.doesNotMatch(r.answer,/\d/);
});

test('a mixed sovereign and agency row stays explicitly mixed and excludes employee assets', () => {
  const pensionPage=['Employee benefit plans', 'Pension plan assets measured at fair value',
    'U.S. government bonds 123 210'];
  const issuerPage=['Schedule I — Summary of investments', 'Fixed maturity securities available for sale',
    'Amortized cost and fair value', 'U.S. government and agency 560 545', 'Municipals 43 55'];
  const regulation=['Regulatory requirements for central clearing of Treasury securities'];
  const question='不含机构券的纯美国国债账面金额是多少？';
  const result=findDisclosurePassages([pensionPage,regulation,issuerPage],question);
  assert.deepEqual(result.citations.map(c=>c.page),[3]);
  assert.match(result.answer,/无法确定纯国债余额/);
  assert.doesNotMatch(result.answer,/545|560/);
  assert.equal(findDisclosurePassages([pensionPage,regulation],question).verification,'insufficient_evidence');
  assert.equal(findDisclosurePassages([pensionPage,issuerPage],'员工养老金计划的政府债券持仓？').citations[0].page,1);
});

test('distinguishes a payment network revenue table from a segment description', () => {
  const serviceTable=['Note 4—Revenue', 'Revenue by category', 'For the years ended December 31',
    'Service revenue ........ 120 105', 'Data processing revenue ........ 95 80', 'Net revenue 215 185'];
  const p=findDisclosurePassages([['Payment services is our single reportable segment.'],serviceTable],'支付服务收入在哪个附注？');
  assert.equal(p.citations[0].page,2);
  assert.match(p.citations[0].quote,/processing revenue/);
  assert.match(p.answer,/按收入类别/);
  assert.equal(findDisclosurePassages([serviceTable],'支付服务收入在哪个附注？').verification,'insufficient_evidence');
});
