// Adapter contract for company deployments. Call only with server-controlled dependencies.
// authenticate verifies the session/token and returns {issuer, subject}, or null.
// findPrincipal resolves that exact pair to a local principal; it does not provision one.
// loadMembership reads the current membership and grants from the authorization store.
function unavailable(status, message) {
  return Object.assign(new Error(message), {status});
}

function identifier(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function resolveCompanyActor(request, companyId, {authenticate, findPrincipal, loadMembership}) {
  const identity = await authenticate(request);
  if (!identifier(identity?.issuer) || !identifier(identity?.subject)) {
    throw unavailable(401, '需要有效的公司身份');
  }
  if (!identifier(companyId)) throw unavailable(403, '缺少公司空间权限');

  const principal = await findPrincipal({issuer: identity.issuer, subject: identity.subject});
  if (!identifier(principal?.id) || !['user', 'service'].includes(principal.kind) || principal.status !== 'active') {
    throw unavailable(403, '缺少公司空间权限');
  }

  const record = await loadMembership({companyId, principalId: principal.id});
  const member = record?.membership;
  if (member?.status !== 'active' || member.companyId !== companyId || member.principalId !== principal.id ||
      member.revokedAt != null || (member.expiresAt != null && !(Date.parse(member.expiresAt) > Date.now())) ||
      !Array.isArray(record.grants)) {
    throw unavailable(403, '缺少公司空间权限');
  }
  return {
    principal: {id: principal.id, kind: principal.kind},
    membership: {companyId, principalId: principal.id, status: member.status},
    grants: record.grants.filter(grant => grant?.principalId === principal.id && grant.companyId === companyId),
  };
}

// Sites supplies these display fields after sign-in. Only the verified identity determines access.
export function sitesDisplayName(request){
  const headers=request.headers;
  let name=headers.get('oai-authenticated-user-full-name')?.trim();
  if(name&&headers.get('oai-authenticated-user-full-name-encoding')==='percent-encoded-utf-8'){
    try{name=decodeURIComponent(name).trim();}catch{name='';}
  }
  return (name||headers.get('oai-authenticated-user-email')?.trim()||'').slice(0,256);
}
