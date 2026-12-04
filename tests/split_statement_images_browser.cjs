'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function main() {
  const url=process.argv[2];if(!url)throw Error('Provide the splitagent.html URL.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    for(const width of [390,1280]) {
      const ctx=await browser.newContext({viewport:{width,height:860},serviceWorkers:'block',acceptDownloads:true});
      await ctx.addInitScript(()=>{
        // Inspect every actual canvas text placement, including its final coordinates.
        const fill=CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest) {
          if(this.canvas.width===840) {
            this.canvas.drawn||=[];this.canvas.drawn.push({text,x,y,w:this.measureText(text).width,align:this.textAlign});
            window.lastPaint=this.canvas.drawn;
          }
          return fill.call(this,text,x,y,...rest);
        };
      });
      const p=await ctx.newPage();p.setDefaultTimeout(9000);
      const errors=[];p.on('pageerror',e=>errors.push(e.message));
      const by=id=>p.locator('#'+id);
      await p.goto(url);await by('add-first-member').waitFor();
      const {a,longName}=await p.evaluate(async()=>{
        const names=['晚舟','海棠','私密同行'],roster=[];
        for(const name of names)roster.push(await SplitDevice.saveMember(null,{name}));
        const [a,b,c]=roster.map(r=>r.id);
        await SplitDevice.saveEntry('meal',{description:'不可分享的整张小票标题',currency:'CNY',amount:'35.01',payer:b,
          people:[a,b,c],split_mode:'items',split_values:{},items:[
            {description:'共享餐费',amount:'30.01',people:[a,b]}, {description:'共同优惠',amount:'-1.00',people:[a,b]},
            {description:'私密菜品',amount:'6.00',people:[c]}],
          receipt:{source:'PRIVATE-OCR-6643',amount:'35.01',currency:'CNY',image:document.createElement('canvas').toDataURL('image/jpeg')}});
        const d=await SplitDevice.snapshot();
        await SplitDevice.recordRepayment('part',a,b,'CNY',450,SplitDevice.repaymentState(d.entries,[],'CNY',d.members));
        await SplitDevice.saveEntry('usd',{description:'只在美元显示',amount:'7.77',currency:'USD',payer:b,people:[a],split_mode:'equal',split_values:{}});
        const longName='一二三四五六七八九十'.repeat(3)+'南北';
        await SplitDevice.saveMember(null,{name:longName});
        return {a,longName};
      });
      await p.reload();await by('open-statement').waitFor();await by('currency-view').selectOption('CNY');
      await ctx.setOffline(true);
      await by('open-statement').click();await by('statement-recipient').selectOption(String(a));
      await by('preview-statement-image').click();
      const downloads=[];
      async function readPage(save) {
        await by('save-statement-image').waitFor();
        const waiting=p.waitForEvent('download');await by('save-statement-image').click();const dl=await waiting;
        const bytes=await fs.readFile(await dl.path());
        assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);assert.equal(bytes.readUInt32BE(16),840);
        const height=bytes.readUInt32BE(20);assert.ok(height>=460&&height<=1300,'height '+height);
        if(save)await fs.writeFile(save,bytes);
        const painted=await p.evaluate(async raw=>{
          const img=new Image();img.src='data:image/png;base64,'+raw;await img.decode();
          const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
          const c=canvas.getContext('2d');c.drawImage(img,0,0);const pix=c.getImageData(0,0,img.width,img.height).data;
          return window.lastPaint.map(row=>{
            const left=row.align==='right'?row.x-row.w:row.x;
            let ink=0;
            for(let y=Math.floor(row.y*2);y<Math.min(img.height,(row.y+22)*2);y++){
              for(let x=Math.max(0,Math.floor(left*2));x<Math.min(img.width,Math.ceil((left+row.w)*2));x++){
                const i=(y*img.width+x)*4;if(pix[i]<130 && pix[i+1]<160)ink++;
              }
            }
            return {text:row.text,ink,left,end:left+row.w};
          });
        },bytes.toString('base64'));
        for(const row of painted) {
          assert.ok(row.ink>0,'blank rendered text '+row.text);assert.ok(row.left>=1&&row.end<=419,'clipped '+JSON.stringify(row));
        }
        downloads.push(dl.suggestedFilename());
        return painted.map(v=>v.text);
      }
      let joined='';
      for(let i=0;;i++){
        const save=process.env.SPLIT_IMAGE_SAMPLE && width===390 && i===0?process.env.SPLIT_IMAGE_SAMPLE:null;
        joined+=(await readPage(save)).join('');
        if(!await by('statement-image-pages').isVisible()||await by('statement-image-next').isDisabled())break;
        await by('statement-image-next').click();
      }
      assert.match(joined,/CNY 10\.01/);assert.match(joined,/CNY 4\.50/);assert.match(joined,/CNY -0\.50/);assert.match(joined,/尾差\s*CNY 0\.01/);
      assert.doesNotMatch(joined,/PRIVATE|私密|不可分享|7\.77|美元|只在美元/);
      assert.ok(downloads.every(name=>name.includes('个人-CNY')));
      await by('statement-recipient').selectOption('4');assert.equal(await by('statement-image-panel').isVisible(),false);
      assert.equal(await by('preview-statement-image').isDisabled(),true);
      await by('close-statement').click();
      await p.evaluate(async()=>{
        for(let i=1;i<=34;i++)await SplitDevice.saveEntry('long-'+i,{description:'核对行'+String(i).padStart(2,'0')+'附加项目',
          amount:'0.04',currency:'CNY',payer:2,people:[4],split_mode:'equal',split_values:{}});
      });
      await ctx.setOffline(false);await p.reload();await by('currency-view').selectOption('CNY');await ctx.setOffline(true);
      await by('open-statement').click();await by('statement-recipient').selectOption('4');await by('preview-statement-image').click();
      const all=[];let count=0;
      while(true){
        const page=await readPage();all.push(...page);count++;
        if(await by('statement-image-next').isDisabled())break;
        await by('statement-image-next').click();
      }
      assert.ok(count>3);const compact=all.join('');
      for(let i=1;i<=34;i++)assert.ok(compact.includes('核对行'+String(i).padStart(2,'0')+'附加项目'));
      assert.ok(compact.includes(longName+'的个人对账单'));assert.doesNotMatch(compact,/私密|PRIVATE|不可分享|共享餐费|7\.77/);
      const popupEvent=ctx.waitForEvent('page');await by('print-statement-images').click();const popup=await popupEvent;
      const full=await popup.locator('main').innerText();
      assert.ok(full.includes(longName));for(let i=1;i<=34;i++)assert.ok(full.includes('核对行'+String(i).padStart(2,'0')));
      assert.doesNotMatch(full,/私密|PRIVATE|7\.77/);await popup.close();
      await p.evaluate(()=>{window.open=()=>null;});await by('print-statement-images').click();
      await by('statement-image-note').getByText(/未打开打印页/).waitFor();
      await by('statement-recipient').selectOption('group');await by('statement-details').check();await by('preview-statement-image').click();
      const request=await readPage();assert.ok(request.includes('小组结算清单'));assert.match(request.join(''),/已扣除 1 笔/);
      await by('statement-details').uncheck();assert.equal(await by('statement-image-panel').isVisible(),false);
      await p.evaluate(()=>{HTMLCanvasElement.prototype.toBlob=function(callback){callback(null);};});
      await by('preview-statement-image').click();await by('statement-image-note').getByText(/保存文本/).waitFor();
      assert.equal(await by('save-statement-image').isVisible(),false);assert.ok(await by('download-statement').isEnabled());
      assert.deepEqual(errors,[]);console.log('PASS',width+'px',count+' long pages','real PNG signatures, pixel bounds and ink, private lines, negative discount, one-cent remainder, offline paid amount, full print and fallback');
      await ctx.close();
    }
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
