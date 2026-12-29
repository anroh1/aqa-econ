// Catalogue of AQA A-level Economics (7136) papers, with PMT links, and the question layout used for logging marks.
// Papers 1 and 2: Section A = one of two data-response contexts (answer ONE); Section B = one of three essays (answer ONE).
// Paper 3: Section A = 30 multiple-choice questions; Section B = an investigation (case study).
const PP_BASE='https://pmt.physicsandmathstutor.com/download/Economics/A-level/Past-Papers/AQA/';
const PAPER_INFO={
 1:{name:'Paper 1: Markets and market failure',short:'Paper 1',time:'2 h',total:80,side:'4.1'},
 2:{name:'Paper 2: National and international economy',short:'Paper 2',time:'2 h',total:80,side:'4.2'},
 3:{name:'Paper 3: Economic principles and issues',short:'Paper 3',time:'2 h',total:80,side:'all'}};
const SERIES=['Specimen','June 2017','June 2018','June 2019','June 2020','June 2021','June 2022','June 2023','June 2024','June 2025'];
// PMT labels the 2020 and 2021 papers "June", but those exams were sat in the autumn series
const SERIES_NOTE={'June 2020':'sat in the autumn 2020 series','June 2021':'sat in the autumn 2021 series'};
// group: which questions are alternatives (the student answers one option in each group)
function layout(p){
 if(p<3){const ctx=(c,o)=>[{q:String(o+1).padStart(2,'0'),max:2},{q:String(o+2).padStart(2,'0'),max:4},{q:String(o+3).padStart(2,'0'),max:9},{q:String(o+4).padStart(2,'0'),max:25}].map(x=>({...x,grp:'A',opt:c}));
  const ess=(e,o)=>[{q:String(o).padStart(2,'0'),max:15},{q:String(o+1).padStart(2,'0'),max:25}].map(x=>({...x,grp:'B',opt:e}));
  return {groups:{A:{name:'Section A: data response',opts:{'1':'Context 1','2':'Context 2'}},B:{name:'Section B: essay',opts:{'1':'Essay 1','2':'Essay 2','3':'Essay 3'}}},
   qs:[...ctx('1',0),...ctx('2',4),...ess('1',9),...ess('2',11),...ess('3',13)]}}
 // Paper 3: MCQs logged as one block (with the numbers got wrong); Section B parts are editable because their split varies
 return {groups:{},qs:[{q:'MCQ',max:30,mcq:true,label:'Section A: 30 multiple-choice'},{q:'31',max:10},{q:'32',max:15},{q:'33',max:25}],edit:true}}
const PAPERS=[];for(const p of [1,2,3])for(const s of SERIES){const f=k=>PP_BASE+`Paper-${p}/${k}/${encodeURIComponent(s+' '+k)}.pdf`;
 PAPERS.push({id:`P${p}-${s.replace(/\s/g,'')}`,p,series:s,qp:f('QP'),ms:f('MS'),ins:p===3?f('IN'):null,note:SERIES_NOTE[s]||''})}
// common feedback points (both sides can tag a question with these)
const FB_TAGS=['Definition missing','Diagram missing or wrong','Chain of analysis too short','Data not used','No real-world example','No evaluation','Evaluation not justified','No final judgement','Misread the question','Calculation error','Ran out of time'];
const BANDS=[['MCQ',x=>x.mcq],['2',x=>x.max===2],['4',x=>x.max===4],['9–10',x=>x.max===9||x.max===10],['15',x=>x.max===15],['25',x=>x.max===25]];
if(typeof module!=='undefined')module.exports={PAPERS,PAPER_INFO,layout,FB_TAGS,BANDS};
