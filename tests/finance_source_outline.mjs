import assert from 'node:assert/strict';
import {pdfOutlineEntries} from '../docs/studio/source-page-viewer.mjs';

const reference={num:46,gen:0};
const chapter=(title,dest,overrides={})=>({title,dest,items:[],...overrides});
const named=[],references=[];
const tree=[
  chapter('Financial review',null,{items:[
    chapter('Consolidated Statement of Profit or Loss','statement'),
    chapter('Consolidated Balance Sheet',[3]),
    chapter('Research <draft> overview',[6]),
  ]}),
  chapter('Notes to the consolidated financial statements',[reference]),
  chapter('External site',[1],{url:'https://example.test'}),
  chapter('Hidden external action',[1],{unsafeUrl:'https://example.test'}),
  chapter('Opaque action',[1],{action:'LastPage'}),
  chapter('Remote-like name','https://example.test'),
  chapter('Unresolved name','missing'),
  chapter('Invalid reference',[{num:-1,gen:0}]),
  chapter('Outside PDF',[10]),
  chapter('Negative page',[-1]),
];
const pdf={
  numPages:10,getOutline:async()=>tree,
  getDestination:async name=>{named.push(name);return name==='statement'?[2]:null;},
  getPageIndex:async ref=>{references.push(ref);return 5;},
};
assert.deepEqual(await pdfOutlineEntries(pdf),[
  {title:'Consolidated Statement of Profit or Loss',page:3,category:'利润表'},
  {title:'Consolidated Balance Sheet',page:4,category:'资产负债表'},
  {title:'Research <draft> overview',page:7,category:''},
  {title:'Notes to the consolidated financial statements',page:6,category:'财报附注'},
]);
assert.deepEqual(named,['statement','missing']);
assert.deepEqual(references,[reference]);
assert.deepEqual(await pdfOutlineEntries({...pdf,getOutline:async()=>null}),[]);
assert.deepEqual(await pdfOutlineEntries({...pdf,getOutline:async()=>Array(1201).fill(tree[0])}),[]);
const broken=chapter('Broken reference',[reference]);
assert.deepEqual(await pdfOutlineEntries({...pdf,getOutline:async()=>[broken,chapter('Cover',[0])],getPageIndex:async()=>{throw Error('unknown ref');}}),[
  {title:'Cover',page:1,category:''},
]);
console.log('PASS nested and named internal PDF bookmarks, actual page index, plain text titles, external/broken/bounds and absent outlines');
