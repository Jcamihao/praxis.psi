import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, Injector, afterNextRender, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { X } from 'lucide-angular';
import type { StatusShape } from '../ui/status-dot.component';
import {
  AgendaService,
  Compromisso,
  DadosCompromisso,
  EstadoGoogle,
  TipoContaGoogle,
} from './agenda.service';
import { Paciente, PacientesService } from '../pacientes/pacientes.service';
import { ButtonComponent } from '../ui/button.component';
import { CardComponent } from '../ui/card.component';
import { ErrorStateComponent } from '../ui/error-state.component';
import { FieldComponent } from '../ui/field.component';
import { IconButtonComponent } from '../ui/icon-button.component';
import { NoticeComponent } from '../ui/notice.component';
import { StatusDotComponent } from '../ui/status-dot.component';

interface DiaSemana {
  data: Date;
  chave: string;
  rotulo: string;
  hoje: boolean;
  compromissos: Compromisso[];
}

const FORMAS_ESTADO: Record<Compromisso['estado'], StatusShape> = {
  AGENDADO: 'ring',
  CANCELADO: 'dash',
  REALIZADO: 'filled',
  FALTOU: 'square-outline',
};

const NOMES_DIAS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
const HORA = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const DATA_SEMANA = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });

function chaveData(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function segunda(d: Date): Date {
  const data = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  data.setDate(data.getDate() - ((data.getDay() + 6) % 7));
  return data;
}

function isoLocal(d: Date): string {
  return `${chaveData(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00${-d.getTimezoneOffset() >= 0 ? '+' : '-'}${String(Math.floor(Math.abs(d.getTimezoneOffset()) / 60)).padStart(2, '0')}:${String(Math.abs(d.getTimezoneOffset()) % 60).padStart(2, '0')}`;
}

function paraCampo(iso: string): string {
  const d = new Date(iso);
  return `${chaveData(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function paraIso(valor: string): string {
  return isoLocal(new Date(valor));
}

function ocorreNoDia(compromisso: Compromisso, data: Date): boolean {
  const inicioDia = new Date(data.getFullYear(), data.getMonth(), data.getDate());
  const fimDia = new Date(inicioDia);
  fimDia.setDate(fimDia.getDate() + 1);
  return new Date(compromisso.inicio) < fimDia && new Date(compromisso.fim) > inicioDia;
}

@Component({
  selector: 'app-agenda-page',
  imports: [
    ReactiveFormsModule,
    ButtonComponent,
    CardComponent,
    ErrorStateComponent,
    FieldComponent,
    IconButtonComponent,
    NoticeComponent,
    StatusDotComponent,
  ],
  templateUrl: './agenda.page.html',
  styleUrl: './agenda.page.scss',
})
export class AgendaPage {
  readonly icones = { X };
  private readonly agenda = inject(AgendaService);
  private readonly pacientesApi = inject(PacientesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  readonly hoje = new Date();
  readonly inicioSemana = signal(segunda(this.hoje));
  readonly dias = signal<DiaSemana[]>([]);
  readonly pacientes = signal<Paciente[]>([]);
  readonly google = signal<EstadoGoogle | null>(null);
  readonly carregando = signal(true);
  readonly erroCarga = signal(false);
  readonly mensagem = signal('');
  readonly erroGeral = signal('');
  readonly contaEscolhida = signal<TipoContaGoogle>('PESSOAL');
  readonly conectando = signal(false);
  readonly desconectando = signal(false);
  readonly confirmarDesconexao = signal(false);
  readonly compromissoEditando = signal<string | null>(null);
  readonly compromissoConfirmando = signal<string | null>(null);
  readonly ocupado = signal(false);
  readonly formularioAberto = signal(false);
  readonly semanaLabel = signal('');

  readonly form = new FormGroup({
    pacienteId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    inicio: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    fim: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    modalidade: new FormControl<'PRESENCIAL' | 'REMOTA'>('PRESENCIAL', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  constructor() {
    this.atualizarDias();
    forkJoin({
      compromissos: this.agenda.listar(isoLocal(this.inicioSemana()), isoLocal(this.fimSemana())),
      pacientes: this.pacientesApi.listar(),
      google: this.agenda.estadoGoogle(),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ compromissos, pacientes, google }) => {
          this.pacientes.set(pacientes);
          this.google.set(google);
          this.atribuir(compromissos);
          this.carregando.set(false);
        },
        error: () => {
          this.carregando.set(false);
          this.erroCarga.set(true);
        },
      });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const resultado = params.get('google');
      if (resultado !== 'conectado' && resultado !== 'erro') return;
      this.mensagem.set(
        resultado === 'conectado'
          ? 'Conta Google conectada. A agenda já pode sincronizar compromissos.'
          : 'Não foi possível conectar a conta Google. Tente de novo.',
      );
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {},
        replaceUrl: true,
      });
    });
  }

  fimSemana(): Date {
    const fim = new Date(this.inicioSemana());
    fim.setDate(fim.getDate() + 7);
    return fim;
  }

  moverSemana(dias: number): void {
    const nova = new Date(this.inicioSemana());
    nova.setDate(nova.getDate() + dias);
    this.inicioSemana.set(nova);
    this.atualizarDias();
    this.carregarAgenda();
  }

  irHoje(): void {
    this.inicioSemana.set(segunda(new Date()));
    this.atualizarDias();
    this.carregarAgenda();
  }

  nomePaciente(id: string): string {
    return this.pacientes().find((p) => p.id === id)?.nome ?? 'Paciente não encontrado';
  }

  hora(iso: string): string {
    return HORA.format(new Date(iso));
  }

  rotuloEstado(estado: Compromisso['estado']): string {
    return {
      AGENDADO: 'Agendado',
      CANCELADO: 'Cancelado',
      REALIZADO: 'Realizado',
      FALTOU: 'Faltou',
    }[estado];
  }

  // Status por forma (brandbook): anel = esperando, preto = pronto, quadrado vazado = problema, traco = cancelado.
  formaEstado(estado: Compromisso['estado']): StatusShape {
    return FORMAS_ESTADO[estado];
  }

  rotuloSincronizacao(estado: Compromisso['sincronizacao']): string {
    return {
      SINCRONIZADO: 'Sincronizado',
      PENDENTE: 'Sincronizando',
      FALHOU: 'Falha na sincronização',
    }[estado];
  }

  abrirNovo(): void {
    this.limparAvisos();
    this.compromissoEditando.set(null);
    this.form.controls.pacienteId.enable();
    this.form.reset({ pacienteId: '', inicio: '', fim: '', modalidade: 'PRESENCIAL' });
    this.formularioAberto.set(true);
    this.agendarFoco('ag-paciente');
  }

  editar(c: Compromisso): void {
    if (c.estado !== 'AGENDADO') return;
    this.limparAvisos();
    this.compromissoEditando.set(c.id);
    this.form.controls.pacienteId.disable();
    this.form.reset({
      pacienteId: c.pacienteId,
      inicio: paraCampo(c.inicio),
      fim: paraCampo(c.fim),
      modalidade: c.modalidade,
    });
    this.formularioAberto.set(true);
    this.agendarFoco('ag-inicio');
  }

  fecharFormulario(): void {
    if (this.ocupado()) return;
    this.formularioAberto.set(false);
    this.compromissoEditando.set(null);
    this.agendarFoco('ag-novo');
  }

  erroCampo(campo: 'pacienteId' | 'inicio' | 'fim' | 'modalidade'): string {
    const control = this.form.controls[campo];
    if (!control.touched || !control.errors) return '';
    if (control.errors['horario']) return 'O horário conflita com outro compromisso.';
    if (control.errors['periodo']) return 'O fim precisa ser depois do início.';
    return campo === 'pacienteId' ? 'Escolha um paciente.' : 'Preencha este campo.';
  }

  salvar(): void {
    this.limparAvisos();
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focarPrimeiroErro();
      return;
    }
    const v = this.form.getRawValue();
    if (new Date(v.fim).getTime() <= new Date(v.inicio).getTime()) {
      this.form.controls.fim.setErrors({ periodo: true });
      this.form.controls.fim.markAsTouched();
      this.agendarFoco('ag-fim');
      return;
    }
    const dados: DadosCompromisso = {
      inicio: paraIso(v.inicio),
      fim: paraIso(v.fim),
      modalidade: v.modalidade,
    };
    this.ocupado.set(true);
    const editando = this.compromissoEditando();
    const pedido = editando
      ? this.agenda.editar(editando, dados)
      : this.agenda.criar(v.pacienteId, dados);
    pedido.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.ocupado.set(false);
        this.formularioAberto.set(false);
        this.compromissoEditando.set(null);
        this.mensagem.set(editando ? 'Compromisso atualizado.' : 'Compromisso criado.');
        this.carregarAgenda();
        this.agendarFoco('ag-novo');
      },
      error: (e: HttpErrorResponse) => {
        this.ocupado.set(false);
        const detalhe = (e.error as { message?: unknown } | null)?.message;
        if (e.status === 409 && detalhe === 'Horario em conflito') {
          this.form.controls.inicio.setErrors({ horario: true });
          this.form.controls.inicio.markAsTouched();
          this.agendarFoco('ag-inicio');
          return;
        }
        this.erroGeral.set(
          e.status === 503
            ? 'Google está indisponível. Tente de novo.'
            : e.status === 409
              ? 'A conta Google não permite esta ação. Confira a conexão e tente de novo.'
              : 'Não foi possível salvar. Confira os campos e tente de novo.',
        );
        this.agendarFoco('ag-salvar');
      },
    });
  }

  iniciarOAuth(): void {
    if (this.conectando()) return;
    this.mensagem.set('');
    this.erroGeral.set('');
    this.conectando.set(true);
    this.agenda
      .conectar(this.contaEscolhida())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ url }) => {
          this.conectando.set(false);
          // URL recebida é usada só para iniciar OAuth; nunca guardada nem anexada ao histórico.
          window.location.assign(url);
        },
        error: () => {
          this.conectando.set(false);
          this.erroGeral.set('Não foi possível iniciar a conexão Google. Tente de novo.');
          this.agendarFoco('ag-conectar');
        },
      });
  }

  pedirDesconexao(): void {
    this.confirmarDesconexao.set(true);
    this.agendarFoco('ag-cancelar-desconexao');
  }

  cancelarDesconexao(): void {
    this.confirmarDesconexao.set(false);
    this.agendarFoco('ag-desconectar');
  }

  desconectar(): void {
    if (this.desconectando()) return;
    this.desconectando.set(true);
    this.agenda
      .desconectar()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.desconectando.set(false);
          this.confirmarDesconexao.set(false);
          this.google.set({ conectado: false });
          this.mensagem.set('Conta Google desconectada.');
        },
        error: (e: HttpErrorResponse) => {
          this.desconectando.set(false);
          this.confirmarDesconexao.set(false);
          this.erroGeral.set(
            e.status === 409
              ? 'Cancele os compromissos agendados antes de desconectar.'
              : 'Não foi possível desconectar a conta. Tente de novo.',
          );
          this.agendarFoco('ag-desconectar');
        },
      });
  }

  pedirCancelamento(c: Compromisso): void {
    this.compromissoConfirmando.set(c.id);
    this.agendarFoco(`ag-cancelar-${c.id}`);
  }

  cancelarCancelamento(id: string): void {
    this.compromissoConfirmando.set(null);
    this.agendarFoco(`ag-cancelar-pedir-${id}`);
  }

  cancelarCompromisso(c: Compromisso): void {
    this.mutacao(c, this.agenda.cancelar(c.id), 'Compromisso cancelado.');
  }

  marcar(c: Compromisso, estado: 'REALIZADO' | 'FALTOU'): void {
    this.mutacao(
      c,
      this.agenda.mudarEstado(c.id, estado),
      estado === 'REALIZADO'
        ? 'Compromisso marcado como realizado.'
        : 'Compromisso marcado como falta.',
    );
  }

  private mutacao(
    c: Compromisso,
    pedido: ReturnType<AgendaService['cancelar']>,
    sucesso: string,
  ): void {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    pedido.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.ocupado.set(false);
        this.compromissoConfirmando.set(null);
        this.mensagem.set(sucesso);
        this.carregarAgenda();
        this.agendarFoco(`ag-item-${c.id}`);
      },
      error: (e: HttpErrorResponse) => {
        this.ocupado.set(false);
        this.compromissoConfirmando.set(null);
        this.erroGeral.set(
          e.status === 503
            ? 'Google está indisponível. Tente de novo.'
            : 'Não foi possível atualizar o compromisso. Confira a agenda.',
        );
        this.agendarFoco(`ag-item-${c.id}`);
      },
    });
  }

  carregarAgenda(): void {
    this.agenda
      .listar(isoLocal(this.inicioSemana()), isoLocal(this.fimSemana()))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => {
          this.erroCarga.set(false);
          this.atribuir(lista);
        },
        error: () => this.erroCarga.set(true),
      });
  }

  private atribuir(lista: Compromisso[]): void {
    this.dias.update((dias) =>
      dias.map((dia) => ({
        ...dia,
        compromissos: lista.filter((c) => ocorreNoDia(c, dia.data)),
      })),
    );
  }

  private atualizarDias(): void {
    const inicio = this.inicioSemana();
    const fim = new Date(inicio);
    fim.setDate(fim.getDate() + 6);
    this.semanaLabel.set(`${DATA_SEMANA.format(inicio)} – ${DATA_SEMANA.format(fim)}`);
    this.dias.set(
      Array.from({ length: 7 }, (_, i) => {
        const data = new Date(inicio);
        data.setDate(data.getDate() + i);
        return {
          data,
          chave: chaveData(data),
          rotulo: NOMES_DIAS[i],
          hoje: chaveData(data) === chaveData(new Date()),
          compromissos: [],
        };
      }),
    );
  }

  private limparAvisos(): void {
    this.mensagem.set('');
    this.erroGeral.set('');
    for (const control of Object.values(this.form.controls)) {
      const erros = control.errors;
      if (!erros) continue;
      const restantes = Object.fromEntries(
        Object.entries(erros).filter(([nome]) => nome !== 'horario' && nome !== 'periodo'),
      );
      control.setErrors(Object.keys(restantes).length ? restantes : null);
    }
  }

  private focarPrimeiroErro(): void {
    const id = Object.keys(this.form.controls).find(
      (key) => this.form.controls[key as keyof typeof this.form.controls].invalid,
    );
    if (id) this.agendarFoco(`ag-${id}`);
  }

  private agendarFoco(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }
}
