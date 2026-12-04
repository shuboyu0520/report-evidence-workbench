'use strict';
const {strict:assert} = require('node:assert');
const {chromium} = require('playwright');

// Physical pages of the issuers' FY2024 PDFs. File paths are supplied by the reviewer.
// Only test public data here. The application must not present a passage as an exact amount.
async function run() {
  const [entry, payments, insurance, network, insurer] = process.argv.slice(2);
  if (!insurance) throw Error('Usage: node check_finance_disclosure_pdf.cjs <URL> <Global Payments AR.pdf> <Jackson AR.pdf>');
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    await page.goto(entry);
    let failed = false;
    const cases = [
      [payments,'财报是否单列支付服务收入？若有，在哪个业务分部或附注披露？',[43,44,85,86], /merchant solutions|issuer solutions/i],
      [insurance,'投资附注是否单列政府债券持仓？若有，其账面金额是多少？',[81,131,206], /U\.S\. government securities/i],
    ];
    if (network && insurer) cases.push(
      [network,cases[0][1],[81],/processing revenue|service revenue/i,/按收入类别/],
      [insurer,cases[1][1],[210,296],/government and agency/i,/合并行/],
      [insurer,'只看投资附注的 U.S. government and agency 这一行，不含机构债的纯美国国债账面金额是多少？',
        [210,296],/government and agency/i,/无法确定纯国债余额/],
    );
    for (const [file,question,expectedPages,evidence,scope] of cases) {
      await page.locator('#report-file').setInputFiles(file);
      await page.locator('#report-question').fill(question);
      await page.locator('#report-ask').click();
      await page.locator('.answer-state').waitFor({timeout:90000});
      const citations = await page.locator('#report-citations .citation').evaluateAll(nodes=>nodes.map(node=>({
        page:Number(node.querySelector('a')?.textContent.match(/\d+/)?.[0]),
        quote:node.querySelector('blockquote')?.textContent || '',
      })));
      const answer = await page.locator('.answer-text').innerText();
      const hit = citations.find(c=>expectedPages.includes(c.page) && evidence.test(c.quote));
      console.log(JSON.stringify({question,pages:citations.map(c=>c.page), matchingPage:hit?.page || null,
        verifiedAmountClaim:/\d|已核对金额/.test(answer)}));
      assert.doesNotMatch(answer, /\d|已核对金额/);
      if (scope) assert.match(answer,scope);
      if (!hit) {failed = true; continue;}
      await page.getByRole('link',{name:'原文第 '+hit.page+' 页',exact:true}).first().click();
      await page.locator('dialog[open]').waitFor();
      await page.keyboard.press('Escape');
    }
    assert.ok(!failed,'At least one original note was not returned among the top three citations.');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
