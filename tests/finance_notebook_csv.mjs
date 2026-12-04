import {strict as assert} from 'node:assert';
import test from 'node:test';
import {notebookCSV} from '../docs/studio/finance-notebook-csv.mjs';

test('spreadsheet preserves signed values, quote punctuation and old notebook entries',()=>{
  const data=notebookCSV([{source:'=user supplied name',question:'Is "A", in scope?',status:'原表',
    fact:{value:'-3,460',unit:'百万美元',currency:'USD'},
    answer:'Checked',citations:[{page:2,quote:'First line\nSecond line'}]},
    {source:'Legacy',question:'Earlier question',note:'Historical note\nwith its original evidence'},
    {source:'Long integer',fact:{value:'10000000000000001'},citations:[]}]);
  assert.match(data,/"'=user supplied name"/);
  assert.match(data,/"Is ""A"", in scope\?"/);
  assert.match(data,/"-3460","百万美元","USD"/);
  assert.match(data,/"First line\nSecond line"/);
  assert.match(data,/"Historical note\nwith its original evidence"/);
  assert.match(data,/"'10000000000000001"/);
  assert.doesNotMatch(data,/undefined/);
});
