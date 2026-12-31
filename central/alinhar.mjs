// Deixa como "latest" no GitHub a versão que o dono liberou para todos na Central.
// Os apps até a 1.4.11 só olham o "latest"; os novos também perguntam à Central.
import { pathToFileURL } from 'node:url';

/**
 * O que fazer, sem rede. `releases`: { id, tag, codigo, previa }, só as que têm version.json válido.
 * `atual`: a tag do "latest" de agora. `central`: { todos: {codigo, nome, sha256} | null, pausadas: [codigo] }.
 */
export function decidir({ central, releases, atual }) {
  const agora = releases.find((r) => r.tag === atual) ?? null;
  const pausadas = new Set(central.pausadas);
  const caiu = agora !== null && pausadas.has(agora.codigo);
  const liberada = central.todos;
  if (liberada && (caiu || liberada.codigo > (agora?.codigo ?? 0))) {
    const alvo = releases.find((r) => r.codigo === liberada.codigo);
    if (!alvo) throw new Error(`a ${liberada.nome} (${liberada.codigo}) está liberada na Central, mas não tem lançamento público no GitHub`);
    return { promover: alvo, recolher: caiu ? agora : null };
  }
  if (!caiu) return null;
  // A pausada era a única da Central: volta para a última que já era pública antes dela.
  const anterior = releases.filter((r) => !r.previa && !pausadas.has(r.codigo) && r.codigo < agora.codigo)
    .sort((a, b) => b.codigo - a.codigo)[0];
  if (!anterior) throw new Error(`a ${agora.tag} foi pausada e não há versão anterior para voltar`);
  return { promover: anterior, recolher: agora };
}

/** O lançamento precisa ser, byte a byte, o que a Central anunciou. */
export function conferir(manifesto, apk, liberada) {
  const erros = [];
  if (manifesto?.versionCode !== liberada.codigo) erros.push('código');
  if (manifesto?.versionName !== liberada.nome) erros.push('nome');
  if (manifesto?.sha256?.toLowerCase() !== liberada.sha256) erros.push('sha256 do version.json');
  if (apk?.state !== 'uploaded' || apk?.digest !== `sha256:${liberada.sha256}`) erros.push('arquivo do APK');
  if (erros.length) throw new Error(`a ${liberada.nome} não confere com a Central: ${erros.join(', ')}`);
}

export function lerCentral(x) {
  const t = x?.todos ?? null;
  const ok = Array.isArray(x?.pausadas) && x.pausadas.every(Number.isInteger) &&
    (t === null || (Number.isInteger(t.codigo) && /^\d+(\.\d+){1,3}$/.test(t.nome) && /^[0-9a-f]{64}$/.test(t.sha256)));
  if (!ok) throw new Error('a Central respondeu algo que não entendi');
  return { todos: t, pausadas: x.pausadas };
}

async function pedir(url, opcoes = {}) {
  for (let vez = 1; ; vez++) {
    try {
      const r = await fetch(url, { ...opcoes, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return await r.json();
      const erro = new Error(`${opcoes.method ?? 'GET'} ${new URL(url).pathname}: HTTP ${r.status}`);
      erro.definitivo = r.status < 500 && r.status !== 429;
      throw erro;
    } catch (e) {
      if (e.definitivo || vez === 3) throw e;
      await new Promise((ok) => setTimeout(ok, vez * 3000));
    }
  }
}

async function principal({ CENTRAL_URL, CENTRAL_CHAVE, GH_TOKEN, GITHUB_REPOSITORY, SO_MOSTRAR }) {
  const api = `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases`;
  const gh = { Accept: 'application/vnd.github+json', ...(GH_TOKEN && { Authorization: `Bearer ${GH_TOKEN}` }) };
  const central = lerCentral(await pedir(CENTRAL_URL, {
    method: 'POST', headers: { apikey: CENTRAL_CHAVE, 'Content-Type': 'application/json' }, body: '{}',
  }));
  const atual = (await pedir(`${api}/latest`, { headers: gh })).tag_name;
  const releases = [];
  for (const r of await pedir(`${api}?per_page=30`, { headers: gh })) {
    const manifesto = r.assets.find((a) => a.name === 'version.json');
    if (r.draft || !manifesto) continue;
    const m = await pedir(manifesto.browser_download_url).catch(() => null);
    if (!Number.isInteger(m?.versionCode)) continue;
    releases.push({ id: r.id, tag: r.tag_name, codigo: m.versionCode, previa: r.prerelease, m, apk: r.assets.find((a) => a.name === 'auralis.apk') });
  }
  const plano = decidir({ central, releases, atual });
  if (!plano) return console.log(`Nada a fazer: a versão atual no GitHub é a ${atual}.`);
  const { promover, recolher } = plano;
  if (promover.codigo === central.todos?.codigo) conferir(promover.m, promover.apk, central.todos);
  console.log(`${atual} -> ${promover.tag}${recolher ? ` (recolhe a ${recolher.tag}, pausada)` : ''}`);
  if (SO_MOSTRAR === 'true') return console.log('Só mostrando: nada foi mudado.');
  const mudar = (id, corpo) => pedir(`${api}/${id}`, { method: 'PATCH', headers: gh, body: JSON.stringify(corpo) });
  await mudar(promover.id, { prerelease: false, make_latest: 'true' });
  if (recolher) await mudar(recolher.id, { prerelease: true, make_latest: 'false' });
  const ficou = (await pedir(`${api}/latest`, { headers: gh })).tag_name;
  if (ficou !== promover.tag) throw new Error(`mudei para a ${promover.tag}, mas o GitHub ainda responde ${ficou}`);
  console.log(`Pronto: a versão atual no GitHub é a ${ficou}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await principal(process.env);
