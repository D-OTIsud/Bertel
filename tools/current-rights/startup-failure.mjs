/** Return only fixed categories; never return CLI text, URLs, credentials or causes. */
export function classifyStartupFailure(error) {
  const raw = [error?.stdout, error?.stderr].map(value => value?.toString?.() ?? '').join('\n');
  if (/no space left|disk.*full/i.test(raw)) return 'disk_capacity';
  if (/out of memory|oomkill|cannot allocate memory/i.test(raw)) return 'memory_capacity';
  if (/toomanyrequests|rate limit|429/.test(raw)) return 'registry_rate_limit';
  if (/manifest unknown|not found.*manifest|pull access denied|unauthorized.*registry/i.test(raw)) return 'image_unavailable';
  if (/connection refused|network is unreachable|i\/o timeout|TLS handshake|temporary failure.*resolution|dial tcp/i.test(raw)) return 'network_transport';
  if (/unhealthy|health.*check|failed.*healthy/i.test(raw)) return 'service_health';
  if (/database.*(fail|error)|migration.*(fail|error)|initdb.*(fail|error)/i.test(raw)) return 'database_initialization';
  if (error?.code === 'ETIMEDOUT' || /timed out|timeout/i.test(raw)) return 'startup_timeout';
  return 'unclassified';
}
