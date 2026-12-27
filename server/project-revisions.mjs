import {visibilityPrincipal} from './visibility.mjs';

// Keep the v1 serialization used for commands, receipts and connector grants.
// A digest is a comparison key. Every page must still authorize the request.
export async function agentDigest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}

export function revisionAudience({service,actor}){
  if(service)return ['application',service.id,service.generation,service.fingerprint];
  return ['session',visibilityPrincipal(actor),actor?.managementRole,!!actor?.workAssistant,
    actor?.entitlement?.revision,actor?.entitlement?.expiresAt];
}
