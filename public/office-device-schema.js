export const officeDeviceRoles=Object.freeze(['coordinator','triage','pro','con','evidence','risk','counter','emergency','judge','validate','strategy','report']);
export const officeDeviceDefaults=Object.freeze({role:'auto',motion:'system'});
const roles=new Set(['auto',...officeDeviceRoles]);
const motions=new Set(['system','off']);
export function officeDeviceSettings(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||
    !Object.hasOwn(value,'role')||!Object.hasOwn(value,'motion')||
    !roles.has(value.role)||!motions.has(value.motion)) return null;
  return {role:value.role,motion:value.motion};
}
export const officeDeviceOrigin='https://stock-market-desk-phi.vercel.app';
export const officeDeviceRevision=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
