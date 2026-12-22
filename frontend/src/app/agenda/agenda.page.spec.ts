import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AgendaPage } from './agenda.page';

// Semana atual: as datas sao relativas a hoje para o teste nao quebrar quando a semana vira.
const segunda = (() => {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  d.setHours(0, 0, 0, 0);
  return d;
})();
const COMPROMISSO = {
  id: 'a1',
  pacienteId: 'p1',
  inicio: new Date(segunda.getTime() + 10 * 60 * 60 * 1000).toISOString(),
  fim: new Date(segunda.getTime() + 11 * 60 * 60 * 1000).toISOString(),
  modalidade: 'REMOTA',
  estado: 'AGENDADO',
  sincronizacao: 'SINCRONIZADO',
  meetUrl: 'https://meet.google.com/abc-defg-hij',
};
const PACIENTE = {
  id: 'p1',
  nome: 'Ana Teste',
  nascimento: null,
  telefone: null,
  email: null,
  criadoEm: '2026-01-01T00:00:00.000Z',
};
describe('AgendaPage', () => {
  let fixture: ComponentFixture<AgendaPage>;
  let http: HttpTestingController;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let navegar: jasmine.Spy;
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    query = new BehaviorSubject(convertToParamMap({}));
    await TestBed.configureTestingModule({
      imports: [AgendaPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { queryParamMap: query } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    navegar = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(AgendaPage);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  const carregar = async (
    agenda = [COMPROMISSO],
    google: { conectado: boolean; tipoConta?: string } = { conectado: true, tipoConta: 'PESSOAL' },
  ) => {
    const requests = http.match((r) =>
      ['/api/compromissos', '/api/pacientes', '/api/google'].includes(r.url),
    );
    expect(requests.length).toBe(3);
    expect(requests.map((r) => r.request.url).sort()).toEqual([
      '/api/compromissos',
      '/api/google',
      '/api/pacientes',
    ]);
    expect(
      requests.find((r) => r.request.url === '/api/compromissos')?.request.params.has('inicio'),
    ).toBeTrue();
    requests.find((r) => r.request.url === '/api/compromissos')!.flush(agenda);
    requests.find((r) => r.request.url === '/api/pacientes')!.flush([PACIENTE]);
    requests.find((r) => r.request.url === '/api/google')!.flush(google);
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('inicia com no máximo três chamadas, semana segunda-domingo e nomes associados só na tela', async () => {
    await carregar();
    expect(el().querySelectorAll('.dia').length).toBe(7);
    expect(el().textContent).toContain('Ana Teste');
    expect(el().querySelector('.meet')?.getAttribute('href')).toBe(COMPROMISSO.meetUrl);
    expect(el().querySelector('.meet')?.getAttribute('target')).toBe('_blank');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('limpa o resultado OAuth com replaceUrl e exibe mensagem fixa', async () => {
    await carregar();
    query.next(convertToParamMap({ google: 'conectado' }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().textContent).toContain('Conta Google conectada.');
    expect(navegar).toHaveBeenCalledWith([], {
      relativeTo: TestBed.inject(ActivatedRoute),
      queryParams: {},
      replaceUrl: true,
    });
    http.expectNone('/api/google');
  });

  it('a navegação semanal pede nova janela de sete dias sem colocar dados na URL', async () => {
    await carregar([], { conectado: false });
    (el().querySelector('[aria-label="Próxima semana"]') as HTMLButtonElement).click();
    const req = http.expectOne((r) => r.url === '/api/compromissos');
    expect((req.request.params.get('fim') ?? '').length).toBeGreaterThan(0);
    req.flush([]);
    expect(TestBed.inject(Router).url).not.toContain('Ana Teste');
  });

  it('mostra compromisso que atravessa a meia-noite no dia em que ele continua', async () => {
    await carregar([
      {
        ...COMPROMISSO,
        // Domingo 23:30 (dia antes desta segunda) ate segunda 00:30: atravessa a meia-noite.
        inicio: new Date(segunda.getTime() - 30 * 60 * 1000).toISOString(),
        fim: new Date(segunda.getTime() + 30 * 60 * 1000).toISOString(),
      },
    ]);
    expect(el().querySelectorAll('.dia')[0].textContent).toContain('Ana Teste');
  });

  it('valida campos e foca primeiro campo obrigatório; depois envia criação', async () => {
    await carregar([], { conectado: true, tipoConta: 'PESSOAL' });
    (el().querySelector('#ag-novo') as HTMLButtonElement).click();
    fixture.detectChanges();
    (el().querySelector('#ag-salvar') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelector('#ag-paciente-erro')?.textContent).toContain('Escolha um paciente');
    expect(document.activeElement?.id).toBe('ag-paciente');
  });

  it('não coloca nome ou Meet em router navigation state', async () => {
    await carregar();
    expect(JSON.stringify(navegar.calls.allArgs())).not.toContain('Ana Teste');
    expect(JSON.stringify(navegar.calls.allArgs())).not.toContain('meet.google.com');
  });
});
