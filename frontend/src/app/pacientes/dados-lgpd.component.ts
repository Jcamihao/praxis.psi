import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { CircleAlert, CircleCheck, LucideAngularModule } from 'lucide-angular';
import { hojeLocal, mensagemHttp } from '../core/formulario';
import { ButtonComponent } from '../ui/button.component';
import { CONFIRMACAO_EXCLUSAO, PacientesService } from './pacientes.service';

// Nome do arquivo: o do servidor (so letras, numeros, ponto, traco e underline) ou o padrao.
function nomeDoArquivo(disposicao: string | null, pacienteId: string): string {
  const casa = disposicao ? /filename="([A-Za-z0-9._-]+)"/.exec(disposicao) : null;
  return casa ? casa[1] : `paciente-${pacienteId}-${hojeLocal().replace(/-/g, '')}.json`;
}

// Secao "Dados do paciente (LGPD)" do detalhe (item 26). Nenhum dado do paciente sai daqui para
// console, URL, storage ou router state: o arquivo existe so em memoria ate o download.
@Component({
  selector: 'app-dados-lgpd',
  imports: [LucideAngularModule, ButtonComponent],
  templateUrl: './dados-lgpd.component.html',
  styleUrl: './dados-lgpd.component.scss',
})
export class DadosLgpdComponent {
  readonly icones = { CircleAlert, CircleCheck };
  readonly pacienteId = input.required<string>();
  private readonly servico = inject(PacientesService);
  private readonly router = inject(Router);
  private readonly documento = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly abrirRef = viewChild('abrirRef', { read: ElementRef });
  private readonly cancelarRef = viewChild('cancelarRef', { read: ElementRef });
  private urlPendente: string | undefined;
  private temporizador: ReturnType<typeof setTimeout> | undefined;

  readonly exportando = signal(false);
  readonly excluindo = signal(false);
  readonly confirmando = signal(false);
  readonly digitado = signal('');
  readonly erro = signal('');
  readonly aviso = signal('');
  readonly podeExcluir = computed(
    () => this.digitado() === CONFIRMACAO_EXCLUSAO && !this.excluindo(),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.temporizador);
      if (this.urlPendente) URL.revokeObjectURL(this.urlPendente);
      this.urlPendente = undefined;
    });
  }

  exportar(): void {
    if (this.exportando()) return;
    this.limparMensagens();
    this.exportando.set(true);
    this.servico.exportar(this.pacienteId()).subscribe({
      next: (resp: HttpResponse<Blob>) => {
        this.exportando.set(false);
        if (resp.body)
          this.baixar(
            resp.body,
            nomeDoArquivo(resp.headers.get('Content-Disposition'), this.pacienteId()),
          );
        this.aviso.set('Arquivo gerado para download.');
      },
      error: (e: HttpErrorResponse) => {
        this.exportando.set(false);
        if (e.status === 404) this.voltar('nao-encontrado');
        else if (e.status === 413)
          this.erro.set(
            'Este paciente tem registros demais para exportar em um arquivo só. Não foi possível exportar.',
          );
        else this.erro.set(mensagemHttp(e));
      },
    });
  }

  pedirExclusao(): void {
    this.limparMensagens();
    this.digitado.set('');
    this.confirmando.set(true);
    this.focar(this.cancelarRef);
  }

  cancelar(): void {
    if (this.excluindo()) return;
    this.confirmando.set(false);
    this.digitado.set('');
    this.focar(this.abrirRef);
  }

  confirmarExclusao(): void {
    if (!this.podeExcluir()) return;
    this.limparMensagens();
    this.excluindo.set(true);
    this.servico.excluir(this.pacienteId()).subscribe({
      next: () => {
        this.excluindo.set(false);
        this.confirmando.set(false);
        this.digitado.set('');
        void this.router.navigateByUrl('/pacientes', { state: { aviso: 'excluido' } });
      },
      error: (e: HttpErrorResponse) => {
        this.excluindo.set(false);
        if (e.status === 404) this.voltar('nao-encontrado');
        else this.erro.set(mensagemHttp(e));
      },
    });
  }

  // Blob -> link temporario -> clique -> revoga a URL logo depois. Nada vai para storage.
  private baixar(arquivo: Blob, nome: string): void {
    const url = URL.createObjectURL(arquivo);
    this.urlPendente = url;
    const link = this.documento.createElement('a');
    link.href = url;
    link.download = nome;
    this.documento.body.appendChild(link);
    link.click();
    link.remove();
    this.temporizador = setTimeout(() => {
      URL.revokeObjectURL(url);
      this.urlPendente = undefined;
    }, 0);
  }

  private voltar(aviso: 'nao-encontrado'): void {
    void this.router.navigateByUrl('/pacientes', { state: { aviso } });
  }

  private limparMensagens(): void {
    this.erro.set('');
    this.aviso.set('');
  }

  private focar(ref: typeof this.abrirRef): void {
    afterNextRender(() => ref()?.nativeElement.focus(), { injector: this.injector });
  }
}
