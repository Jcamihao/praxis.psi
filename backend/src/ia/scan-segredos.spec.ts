import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const SCRIPT = join(__dirname, '..', '..', 'scripts', 'scan-segredos.mjs');

// Valores montados em runtime: o proprio spec nao tem segredo literal.
const VALOR = 'Zq8' + 'x'.repeat(40);
const HEX64 = 'ab12'.repeat(16);
const HEX40 = 'cd34'.repeat(10);
const PEM = '-----' + 'BEGIN ' + 'RSA PRIVATE KEY' + '-----';

function rodar(arquivos: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-segredos-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [caminho, conteudo] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(dir, caminho)), { recursive: true });
    writeFileSync(join(dir, caminho), conteudo);
  }
  execFileSync('git', ['add', '-A'], { cwd: dir });
  const r = spawnSync('node', [SCRIPT], { cwd: dir, encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}${r.stderr}` };
}

describe('scan:segredos', () => {
  it('passa em repo limpo e em placeholders de documentacao', () => {
    const r = rodar({
      'README.md':
        'x-api-key: <chave da IA>\nexport PRAXIS_MASTER_KEY=<64 hex>\nPRAXIS_JWT_SECRET=$(openssl rand -base64 48)\nPRAXIS_IA_API_KEY=\n',
      'src/a.ts':
        "const h = { 'x-api-key': this.config.apiKey };\nconst k = process.env.PRAXIS_IA_API_KEY;\n",
    });
    expect(r.codigo).toBe(0);
  });

  it.each([
    ['x-api-key', `curl -H "x-api-key: ${VALOR}"`, 'IA_API_KEY_COM_VALOR'],
    ['PRAXIS_*', `PRAXIS_MASTER_KEY=${VALOR}`, 'PRAXIS_OU_IA_COM_VALOR'],
    [
      'PRAXIS_IA_API_KEY',
      `PRAXIS_IA_API_KEY="${VALOR}"`,
      'PRAXIS_OU_IA_COM_VALOR',
    ],
    [
      'PRAXIS_IA_API_KEY com 40 hex',
      `PRAXIS_IA_API_KEY=${HEX40}`,
      'PRAXIS_OU_IA_COM_VALOR',
    ],
    ['PEM', PEM, 'CHAVE_PRIVADA_PEM'],
    ['hex64', `const chave = '${HEX64}';`, 'HEX64_EM_ATRIBUICAO'],
  ])(
    'acha %s e imprime so arquivo:linha:tipo, nunca o valor',
    (_n, linha, tipo) => {
      const r = rodar({ 'docs/nota.md': `ok\n${linha}\n` });
      expect(r.codigo).toBe(1);
      expect(r.saida).toContain(`docs/nota.md:2:${tipo}`);
      for (const proibido of [VALOR, HEX64, HEX40, 'rsa private']) {
        expect(r.saida.toLowerCase()).not.toContain(proibido.toLowerCase());
      }
    },
  );

  it('allowlist: teste e .env.example passam so para os tipos liberados', () => {
    const ok = rodar({
      'backend/test/x.e2e-spec.ts': `process.env.PRAXIS_JWT_SECRET = '${VALOR}';\nconst k = '${HEX64}'; const kk = { chave: '${HEX64}' };`,
      'backend/src/a.spec.ts': `PRAXIS_MASTER_KEY: '${VALOR}'`,
      'backend/.env.example': `PRAXIS_MASTER_KEY=${VALOR}`,
    });
    expect(ok.codigo).toBe(0);
    // chave real da IA e PEM nao passam nem em teste
    const ruim = rodar({
      'backend/src/a.spec.ts': `x-api-key: ${VALOR}\n${PEM}`,
    });
    expect(ruim.codigo).toBe(1);
    expect(ruim.saida).toContain(
      'backend/src/a.spec.ts:1:IA_API_KEY_COM_VALOR',
    );
    expect(ruim.saida).toContain('backend/src/a.spec.ts:2:CHAVE_PRIVADA_PEM');
  });

  it('ignora arquivo binario', () => {
    const r = rodar({ 'img.bin': `\0${PEM}` });
    expect(r.codigo).toBe(0);
  });
});
