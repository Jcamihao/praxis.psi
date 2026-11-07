import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { DadosLgpdComponent } from './dados-lgpd.component';

const ID = '11111111-1111-4111-8111-111111111111';
const URL_EXPORTAR = `/api/pacientes/${ID}/exportar`;
const URL_EXCLUIR = `/api/pacientes/${ID}/excluir`;
const CABECALHO =
  'attachment; filename="paciente-11111111-1111-4111-8111-111111111111-20261107.json"';

describe('DadosLgpdComponent', () => {
  let fixture: ComponentFixture<DadosLgpdComponent>;
  let ctrl: HttpTestingController;
  let navegar: jasmine.Spy;
  let criarUrl: jasmine.Spy;
  let revogarUrl: jasmine.Spy;
  let clique: jasmine.Spy;

  beforeEach(async () => {
    jasmine.clock().install();
    TestBed.configureTestingModule({
      imports: [DadosLgpdComponent],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    ctrl = TestBed.inject(HttpTestingController);
    navegar = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    criarUrl = spyOn(URL, 'createObjectURL').and.returnValue('blob:teste/1');
    revogarUrl = spyOn(URL, 'revokeObjectURL');
    clique = spyOn(HTMLAnchorElement.prototype, 'click');
    fixture = TestBed.createComponent(DadosLgpdComponent);
    fixture.componentRef.setInput('pacienteId', ID);
    await fixture.whenStable();
  });
  afterEach(() => {
    jasmine.clock().uninstall();
    ctrl.verify();
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const botao = (texto: string) =>
    Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === texto) ??
    null;
  const campo = () => el().querySelector('#lgpd-digite') as HTMLInputElement | null;
  const digitar = async (valor: string) => {
    const c = campo()!;
    c.value = valor;
    c.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  const clicar = async (rotulo: string) => {
    botao(rotulo)!.click();
    await fixture.whenStable();
  };
  const flush = async (r: TestRequest, corpo: object | Blob, status = 200, headers = {}) => {
    r.flush(corpo, { status, statusText: 'x', headers });
    await fixture.whenStable();
  };
  const exportarComResposta = async (headers: Record<string, string> = {}) => {
    await clicar('Exportar dados');
    await flush(ctrl.expectOne(URL_EXPORTAR), new Blob(['{"versao":1}']), 200, headers);
  };
  const abrirConfirmacao = async () => {
    await clicar('Excluir dados do paciente');
  };

  describe('exportar', () => {
    it('GET como blob e baixa com o nome do Content-Disposition', async () => {
      await clicar('Exportar dados');
      const r = ctrl.expectOne(URL_EXPORTAR);
      expect(r.request.method).toBe('GET');
      expect(r.request.responseType).toBe('blob');
      await flush(r, new Blob(['{}']), 200, { 'Content-Disposition': CABECALHO });
      expect(criarUrl).toHaveBeenCalledTimes(1);
      expect(clique).toHaveBeenCalledTimes(1);
      const link = clique.calls.mostRecent().object as HTMLAnchorElement;
      expect(link.download).toBe('paciente-11111111-1111-4111-8111-111111111111-20261107.json');
      expect(link.href).toBe('blob:teste/1');
    });

    it('sem Content-Disposition usa paciente-<id>-<AAAAMMDD>.json', async () => {
      await exportarComResposta();
      const link = clique.calls.mostRecent().object as HTMLAnchorElement;
      expect(link.download).toMatch(new RegExp(`^paciente-${ID}-\\d{8}\\.json$`));
    });

    it('revoga a URL do blob logo depois do clique', async () => {
      await exportarComResposta({ 'Content-Disposition': CABECALHO });
      expect(revogarUrl).not.toHaveBeenCalled();
      jasmine.clock().tick(1);
      expect(revogarUrl).toHaveBeenCalledWith('blob:teste/1');
    });

    it('nao grava nada em storage, URL nem history.state', async () => {
      const storage = spyOn(Storage.prototype, 'setItem');
      const estado = history.state;
      const urlAntes = location.href;
      await exportarComResposta({ 'Content-Disposition': CABECALHO });
      expect(storage).not.toHaveBeenCalled();
      expect(location.href).toBe(urlAntes);
      expect(history.state).toEqual(estado);
    });

    it('mostra o aviso de dados clinicos em texto legivel', () => {
      expect(el().textContent).toContain(
        'O arquivo tem dados clínicos em texto legível: guarde com cuidado.',
      );
    });

    it('nao envia duas exportacoes ao mesmo tempo', async () => {
      await clicar('Exportar dados');
      await clicar('Exportando…');
      ctrl.expectOne(URL_EXPORTAR);
    });

    it('404: volta a lista com aviso de paciente nao encontrado', async () => {
      await clicar('Exportar dados');
      await flush(ctrl.expectOne(URL_EXPORTAR), new Blob(['{}']), 404);
      expect(navegar).toHaveBeenCalledWith('/pacientes', {
        state: { aviso: 'nao-encontrado' },
      });
    });

    it('413: mensagem clara e sem sair da tela', async () => {
      await clicar('Exportar dados');
      await flush(ctrl.expectOne(URL_EXPORTAR), new Blob(['{}']), 413);
      expect(el().textContent).toContain('registros demais para exportar');
      expect(navegar).not.toHaveBeenCalled();
      expect(botao('Exportar dados')).not.toBeNull();
    });

    it('503: mensagem de falha generica e botao liberado de novo', async () => {
      await clicar('Exportar dados');
      await flush(ctrl.expectOne(URL_EXPORTAR), new Blob(['{}']), 503);
      expect(el().textContent).toContain('Não foi possível concluir agora');
      expect(botao('Exportar dados')).not.toBeNull();
    });
  });

  describe('excluir: confirmacao', () => {
    it('abre a confirmacao com o foco em Cancelar', async () => {
      await abrirConfirmacao();
      expect(el().querySelector('[data-teste="exclusao-confirmacao"]')).not.toBeNull();
      expect(document.activeElement?.textContent?.trim()).toBe('Cancelar');
      expect(ctrl.match(() => true).length).toBe(0);
    });

    it('o texto dos limites aparece na confirmacao', async () => {
      await abrirConfirmacao();
      const texto = el().textContent ?? '';
      expect(texto).toContain('Não pode ser desfeito');
      expect(texto).toContain('backups');
      expect(texto).toContain('conselho profissional');
      expect(texto).toContain('Recomendamos exportar');
    });

    it('Escape cancela sem chamar o servidor e devolve o foco ao botao', async () => {
      await abrirConfirmacao();
      el()
        .querySelector('[data-teste="exclusao-confirmacao"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await fixture.whenStable();
      jasmine.clock().tick(1);
      expect(el().querySelector('[data-teste="exclusao-confirmacao"]')).toBeNull();
      expect(document.activeElement?.textContent?.trim()).toBe('Excluir dados do paciente');
      expect(ctrl.match(() => true).length).toBe(0);
    });

    it('o botao de excluir so habilita com o texto exato EXCLUIR', async () => {
      await abrirConfirmacao();
      const confirmar = () => botao('Excluir dados do paciente') as HTMLButtonElement;
      expect(confirmar().disabled).toBeTrue();
      await digitar('excluir');
      expect(confirmar().disabled).toBeTrue();
      await digitar('EXCLUIR ');
      expect(confirmar().disabled).toBeTrue();
      await digitar('EXCLUIR');
      expect(confirmar().disabled).toBeFalse();
    });

    it('confirmar envia POST com confirmacao EXCLUIR e volta a lista com aviso', async () => {
      await abrirConfirmacao();
      await digitar('EXCLUIR');
      await clicar('Excluir dados do paciente');
      const r = ctrl.expectOne(URL_EXCLUIR);
      expect(r.request.method).toBe('POST');
      expect(r.request.body).toEqual({ confirmacao: 'EXCLUIR' });
      await flush(r, { ok: true, excluidoEm: '2026-11-07T12:00:00.000Z' });
      expect(navegar).toHaveBeenCalledWith('/pacientes', { state: { aviso: 'excluido' } });
    });

    it('404 na exclusao: volta a lista com nao encontrado', async () => {
      await abrirConfirmacao();
      await digitar('EXCLUIR');
      await clicar('Excluir dados do paciente');
      await flush(ctrl.expectOne(URL_EXCLUIR), { message: 'x' }, 404);
      expect(navegar).toHaveBeenCalledWith('/pacientes', {
        state: { aviso: 'nao-encontrado' },
      });
    });

    it('503 na exclusao: mantem a confirmacao aberta com a mensagem', async () => {
      await abrirConfirmacao();
      await digitar('EXCLUIR');
      await clicar('Excluir dados do paciente');
      await flush(ctrl.expectOne(URL_EXCLUIR), { message: 'x' }, 503);
      expect(el().querySelector('[data-teste="exclusao-confirmacao"]')).not.toBeNull();
      expect(el().textContent).toContain('Não foi possível concluir agora');
      expect(navegar).not.toHaveBeenCalled();
    });

    it('nao envia duas exclusoes ao mesmo tempo', async () => {
      await abrirConfirmacao();
      await digitar('EXCLUIR');
      await clicar('Excluir dados do paciente');
      const confirmar = botao('Excluindo…') as HTMLButtonElement;
      expect(confirmar.disabled).toBeTrue();
      ctrl.expectOne(URL_EXCLUIR);
    });
  });

  describe('limpeza ao sair', () => {
    it('ao sair com a confirmacao aberta, nao deixa timer pendente de revogacao', async () => {
      await exportarComResposta({ 'Content-Disposition': CABECALHO });
      fixture.destroy();
      expect(revogarUrl).toHaveBeenCalledWith('blob:teste/1');
    });
  });
});
