// Only ignore full UTC timestamps. Seconds like :31.525Z can look
// like private metrics. Numbers and free text must still be checked.
export function disclosureText(record){
  return JSON.stringify(record,(_,v)=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)?'<iso>':v);
}
