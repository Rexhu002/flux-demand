// Only the controls touched by feedbackForm and its submit handler. The status
// and error live outside the inert editor, just as in the actual dialog.
export function feedbackFixture(dataset,events={}){
  const document={activeElement:null,addEventListener:(name,fn)=>events[name]=fn,
    querySelector:s=>s==='#feedback-form'?form:s==='dialog[open]'&&dialog.open?dialog:null};
  function control(){
    const attrs=new Map();
    return Object.assign(new EventTarget(),{
      dataset:{},isConnected:true,disabled:false,hidden:false,inert:false,
      setAttribute:(k,v)=>attrs.set(k,String(v)),removeAttribute:k=>attrs.delete(k),
      getAttribute:k=>attrs.get(k)??null,
      hasAttribute(k){return k==='data-editor-saving'?Object.hasOwn(this.dataset,'editorSaving'):attrs.has(k);},
      focus(){if(!this.disabled&&!this.hidden)document.activeElement=this;}
    });
  }
  const body=control(),fields=control(),status=control(),error=control(),button=control(),another=control();
  const headClose=control(),close=control(),elements={};
  for(const name of ['text','note','meetingDate','dueDate','demandId'])elements[name]=control();
  const controls={'.dbody':body,'.feedback-fields':fields,'[data-feedback-status]':status,
    '[role="alert"]':error,'[type="submit"]':button,'.actions [data-close]':close};
  status.hidden=true;
  const form=Object.assign(control(),{id:'feedback-form',dataset,elements,
    querySelector:s=>controls[s]??elements[/^\[name="(\w+)"\]$/.exec(s)?.[1]]??null,
    querySelectorAll:s=>s==='[type="submit"]'?dataset.version?[button]:[button,another]:s==='.actions [data-close]'?[close]:[],
    contains:el=>el===form||Object.values(controls).includes(el)||Object.values(elements).includes(el)
  });
  const dialog=Object.assign(control(),{open:true,contains:el=>form.contains(el),
    querySelector:s=>s==='#feedback-form'?form:null,
    querySelectorAll:s=>s==='.dhead [data-close]'?[headClose]:[],
    close(){this.open=false;this.dispatchEvent(new Event('close'));}
  });
  const globals={document,dialog,window:new EventTarget(),AbortController,companyId:'one',location:{hash:'#feedback'}};
  return {globals,form,body,fields,status,error,button,another,headClose,close};
}
