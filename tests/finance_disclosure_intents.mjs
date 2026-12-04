import assert from 'node:assert/strict';
import test from 'node:test';
import {findDisclosurePassages as find} from '../docs/studio/financial-retrieval.mjs';

test('charging policy shows the parties and the fee basis together', () => {
  const pages=[['Customers receive rebates based on payment volume. Issuers receive incentives.'],
    ['Revenue recognition', 'Our payment network generates revenue by charging fees to',
      'customers (issuers and acquirers) for processing transactions. Fees are based primarily on',
      'the dollar volume of purchases and the number of transactions.']];
  const a=find(pages,'支付网络向哪些客户收费？按什么交易活动计费？');
  assert.equal(a.verification,'matching_excerpt');
  assert.deepEqual(a.citations.map(i=>i.page),[2]);
  assert.match(a.citations[0].quote,/issuers and acquirers/);
  assert.match(a.citations[0].quote,/dollar volume/);
  assert.equal(find([pages[0]],'谁向银行卡网络付费，计费依据是什么？').verification,'insufficient_evidence');
});

test('network and other services are matched as rows, not as narrative or geography', () => {
  const rows=[['Our revenue has two categories: payment network and value-added services.', 'Americas 156 99', 'Domestic 15 16'],
    ['Net revenue by category:', 'Payment network $ 300 $ 250','Value-added services and solutions 120 110','Net revenue 420 360']];
  const q='网络和增值业务的收入分开列在哪张原表？', r=find(rows,q);
  assert.deepEqual(r.citations.map(i=>i.page),[2]);
  assert.match(r.citations[0].quote,/Payment network[\s\S]+Value-added services/);
  assert.equal(find([rows[0]],q).verification,'insufficient_evidence');
});

test('income sources need a common income heading and every requested class', () => {
 const holdings=['Investment securities at fair value','Fixed maturities 80 90','Short-term investments 12 13','Other interest income 8 6'];
 const income=['Income from investments','Year ended December 31','Fixed maturities 4 5','Short-term investments 1 2','Other interest income 2 3'];
 const pension=['Employee benefit plans','Pension plan assets',...income];
 const q='投资附注怎样区分固定期限证券、短期投资和其他利息的收益？';
 const r=find([holdings,pension,income],q);
 assert.deepEqual(r.citations.map(i=>i.page),[3]);
 for(const word of ['Income from investments','Fixed maturities','Short-term investments','Other interest income']) assert.ok(r.citations[0].quote.includes(word));
 assert.equal(find([income.slice(0,-1)],q).verification,'insufficient_evidence');
 assert.equal(find([income],'定期存款与短期投资的利息收入分别是多少？').verification,'insufficient_evidence');
 assert.equal(find([[...income.slice(0,2),'Time deposits 3 4',income[3]]],'定期存款与短期投资的利息收入分别是多少？').citations[0].page,1);
 assert.equal(find([['Net investment income 150 160']],q).verification,'insufficient_evidence');
});

test('US and local government holdings keep both classes, table heading and fair value scope', () => {
 const portfolio=['4. Investments','Fair Value   Amortized Cost', 'U.S. and local government securities $ 42 $ 40','Corporate debt $ 24 $ 22'];
 const hierarchy=['Classification of fair value levels','The valuation of U.S. Treasury securities uses quoted prices in active markets.'];
 const pension=['Defined benefit pension plans',...portfolio];
 const collateral=['Collateral held under securities lending agreements',...portfolio];
 const losses=['Investments in an unrealized loss position',...portfolio];
 const q='可否将集团的美国国债公允价值单列？不含市政债和机构债。';
 const r=find([pension,hierarchy,portfolio,collateral,losses],q);
 assert.deepEqual(r.citations.map(i=>i.page),[3]);
 assert.match(r.answer,/地方政府/);
 assert.match(r.answer,/无法确定/);
 assert.doesNotMatch(r.answer,/42|40/);
 assert.match(r.citations[0].quote,/Fair Value/);
});

test('a long split accounting heading still retains a mixed portfolio row in its original schedule',()=>{
 const data=['Schedule I', 'Consolidated Summary of Investments','Year ended December 31','Amortized',
   'Cost', 'Estimated', 'Fair', 'Value', 'Amount', 'Shown', 'on the', 'Balance', 'Sheet', 'Fixed maturities',
   'U.S. government and agency 661 621 621'];
 const q='集团投资附注中不含机构债的纯美国国债账面金额是多少？';
 const r=find([data],q);
 assert.equal(r.verification,'matching_excerpt');
 assert.match(r.citations[0].quote,/government and agency/);
 assert.match(r.answer,/无法确定纯国债/);
});

test('unrelated credit cards, accrued interest and bills receivable do not match generic queries', () => {
 assert.equal(find([['Value added tax']], '今年毛利润是多少？'),null);
 const q='集团的美国国债和地方政府债券有哪些公允价值披露？';
 assert.equal(find([['Government contracts will be awarded soon.','Interest from the local government on past due invoices.']],q).verification,'insufficient_evidence');
});
