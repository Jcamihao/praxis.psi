import { ComponentFixture, TestBed } from '@angular/core/testing';
import { hojeLocal } from '../core/formulario';
import { DadosPaciente, PacienteDadosFormComponent } from './paciente-dados-form.component';
import { Paciente } from './pacientes.service';

const P: Paciente = {
  id: '1',
  nome: 'Maria da Silva',
  nascimento: '1990-05-17',
  telefone: '+55 (11) 99999-0000',
  email: 'maria@exemplo.com',
  criadoEm: '2026-10-31T10:00:00.000Z',
};

describe('PacienteDadosFormComponent', () => {
  let fixture: ComponentFixture<PacienteDadosFormComponent>;
  let enviados: DadosPaciente[];

  const montar = async (entradas: Record<string, unknown> = {}) => {
    TestBed.configureTestingModule({ imports: [PacienteDadosFormComponent] });
    fixture = TestBed.createComponent(PacienteDadosFormComponent);
    for (const [k, v] of Object.entries(entradas)) fixture.componentRef.setInput(k, v);
    enviados = [];
    fixture.componentInstance.salvar.subscribe((d) => enviados.push(d));
    await fixture.whenStable();
  };
  const el = () => fixture.nativeElement as HTMLElement;
  const campo = (nome: string) => el().querySelector(`#pc-${nome}`) as HTMLInputElement;
  const digitar = (nome: string, valor: string) => {
    const i = campo(nome);
    i.value = valor;
    i.dispatchEvent(new Event('input'));
    i.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  };
  const enviar = async () => {
    el().querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
  };
  const invalido = (nome: string) => campo(nome).getAttribute('aria-invalid') === 'true';
  const botao = () => el().querySelector('button[type="submit"]') as HTMLButtonElement;

  describe('vazio (cadastro)', () => {
    beforeEach(() => montar({ rotuloSalvar: 'Cadastrar paciente' }));

    it('tem os 4 campos com ids previsiveis e o rotulo do botao', () => {
      for (const n of ['nome', 'nascimento', 'telefone', 'email']) expect(campo(n)).not.toBeNull();
      expect(botao().textContent?.trim()).toBe('Cadastrar paciente');
    });

    it('so o nome basta: emite os dados sem espacos nas pontas', async () => {
      digitar('nome', '  Maria da Silva ');
      await enviar();
      expect(enviados).toEqual([
        { nome: 'Maria da Silva', nascimento: '', telefone: '', email: '' },
      ]);
    });

    it('emite os opcionais preenchidos', async () => {
      digitar('nome', 'Maria');
      digitar('nascimento', '1990-05-17');
      digitar('telefone', ' +55 (11) 99999-0000 ');
      digitar('email', ' maria@exemplo.com ');
      await enviar();
      expect(enviados).toEqual([
        {
          nome: 'Maria',
          nascimento: '1990-05-17',
          telefone: '+55 (11) 99999-0000',
          email: 'maria@exemplo.com',
        },
      ]);
    });

    it('nome vazio ou so espacos: bloqueia, foca o nome, nao emite', async () => {
      document.body.appendChild(el());
      digitar('nome', '   ');
      await enviar();
      expect(enviados.length).toBe(0);
      expect(invalido('nome')).toBeTrue();
      expect(document.activeElement).toBe(campo('nome'));
      expect(el().querySelector('#pc-nome-erro')?.textContent).toContain('Informe o nome');
      el().remove();
    });

    it('nome com 121 caracteres e bloqueado (120 passa)', async () => {
      digitar('nome', 'a'.repeat(121));
      await enviar();
      expect(enviados.length).toBe(0);
      expect(invalido('nome')).toBeTrue();
      digitar('nome', 'a'.repeat(120));
      await enviar();
      expect(enviados.length).toBe(1);
    });

    it('nascimento futuro e anterior a 1900 sao bloqueados; hoje e 1900-01-01 passam', async () => {
      digitar('nome', 'Maria');
      digitar('nascimento', '2999-01-01');
      await enviar();
      expect(enviados.length).toBe(0);
      expect(invalido('nascimento')).toBeTrue();
      expect(el().querySelector('#pc-nascimento-erro')?.textContent).toContain('futuro');
      digitar('nascimento', '1899-12-31');
      await enviar();
      expect(enviados.length).toBe(0);
      expect(el().querySelector('#pc-nascimento-erro')?.textContent).toContain('1900');
      digitar('nascimento', '1900-01-01');
      expect(invalido('nascimento')).toBeFalse();
      digitar('nascimento', hojeLocal());
      expect(invalido('nascimento')).toBeFalse();
    });

    it('telefone: 7 e 21 caracteres e letras bloqueiam; 8 e 20 com pontuacao passam', () => {
      for (const ruim of ['1234567', '1'.repeat(21), '11 9999-abcd']) {
        digitar('telefone', ruim);
        expect(invalido('telefone')).withContext(ruim).toBeTrue();
      }
      for (const bom of ['12345678', '+55 (11) 9999-0000', '1'.repeat(20)]) {
        digitar('telefone', bom);
        expect(invalido('telefone')).withContext(bom).toBeFalse();
      }
    });

    it('e-mail invalido bloqueia; vazio passa', async () => {
      digitar('nome', 'Maria');
      digitar('email', 'sem-arroba');
      await enviar();
      expect(enviados.length).toBe(0);
      expect(invalido('email')).toBeTrue();
      expect(el().querySelector('#pc-email-erro')?.textContent).toContain('e-mail válido');
      digitar('email', '');
      expect(invalido('email')).toBeFalse();
    });

    it('limpar data esvazia o campo e some com o botao', async () => {
      document.body.appendChild(el());
      digitar('nascimento', '1990-05-17');
      await fixture.whenStable();
      const limpar = Array.from(el().querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Limpar data',
      ) as HTMLButtonElement;
      limpar.click();
      await fixture.whenStable();
      expect(campo('nascimento').value).toBe('');
      expect(document.activeElement).toBe(campo('nascimento'));
      expect(el().textContent).not.toContain('Limpar data');
      el().remove();
    });

    it('labels ligados aos campos e aria-describedby apontando para o erro', () => {
      const campos = el().querySelectorAll('form input');
      expect(campos.length).toBe(4);
      campos.forEach((i) =>
        expect(el().querySelector(`label[for="${i.id}"]`))
          .withContext(i.id)
          .not.toBeNull(),
      );
      digitar('nome', '');
      digitar('email', 'x');
      expect(campo('nome').getAttribute('aria-describedby')).toBe('pc-nome-erro');
      expect(el().querySelector('#pc-email-erro')?.textContent?.trim()).toBeTruthy();
    });

    it('nao guarda nada em localStorage nem sessionStorage', async () => {
      localStorage.clear();
      sessionStorage.clear();
      digitar('nome', 'Maria');
      digitar('email', 'maria@exemplo.com');
      await enviar();
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
    });

    it('enviar() publico valida e emite (usado pelo dialogo)', () => {
      fixture.componentInstance.enviar();
      expect(enviados.length).toBe(0);
      digitar('nome', 'Maria');
      fixture.componentInstance.enviar();
      expect(enviados.length).toBe(1);
    });
  });

  it('enviando: botao travado com "Salvando…" e nada e emitido', async () => {
    await montar({ enviando: true });
    digitar('nome', 'Maria');
    await enviar();
    expect(botao().disabled).toBeTrue();
    expect(botao().textContent?.trim()).toBe('Salvando…');
    expect(enviados.length).toBe(0);
  });

  it('com paciente: preenche os campos; vazio vira ""', async () => {
    await montar({ paciente: P });
    expect(campo('nome').value).toBe('Maria da Silva');
    expect(campo('nascimento').value).toBe('1990-05-17');
    expect(campo('telefone').value).toBe('+55 (11) 99999-0000');
    expect(campo('email').value).toBe('maria@exemplo.com');
    fixture.componentRef.setInput('paciente', {
      ...P,
      telefone: null,
      email: null,
      nascimento: null,
    });
    await fixture.whenStable();
    expect(campo('telefone').value).toBe('');
    expect(campo('nascimento').value).toBe('');
  });

  it('mostra erroGeral e confirmacao com os data-teste de sempre', async () => {
    await montar({ erroGeral: 'Falhou.', confirmacao: 'Alterações salvas.' });
    expect(el().querySelector('[data-teste="erro-geral"]')?.textContent?.trim()).toBe('Falhou.');
    expect(el().querySelector('[data-teste="confirmacao"]')?.textContent?.trim()).toBe(
      'Alterações salvas.',
    );
  });

  it('sem botao proprio: so um submit escondido (Enter envia)', async () => {
    await montar({ comBotao: false });
    expect(botao().hidden).toBeTrue();
    expect(el().textContent).not.toContain('Salvar alterações');
  });
});
