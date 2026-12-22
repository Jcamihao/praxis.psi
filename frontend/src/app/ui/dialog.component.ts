import { Component, ElementRef, effect, input, output, viewChild } from '@angular/core';
import { X } from 'lucide-angular';
import { ButtonComponent } from './button.component';
import { IconComponent } from './icon.component';

let proximoId = 0;

// Dialogo (brandbook): raio 24 sobre fundo preto a 50%, titulo Display Black com ponto azul, botao de fechar
// de 40px. Acao destrutiva em duas etapas: o botao que abre o dialogo e a 1a; aqui o botao de confirmar fica
// escuro (destructive). No celular vira folha que sobe de baixo. Usa <dialog> nativo (foco preso e Esc).
@Component({
  selector: 'app-dialog',
  imports: [ButtonComponent, IconComponent],
  template: `
    <dialog
      #caixa
      [attr.aria-labelledby]="tituloId"
      [class.largo]="wide()"
      closedby="any"
      (cancel)="pedirFechar($event)"
    >
      <div class="corpo">
        <header>
          <h2 [id]="tituloId">{{ title() }}<span aria-hidden="true">.</span></h2>
          <button type="button" class="fechar" aria-label="Fechar" (click)="cancelled.emit()">
            <app-icon [name]="fechar" [size]="18" />
          </button>
        </header>
        <div class="texto"><ng-content /></div>
        <footer>
          <button
            app-button
            type="button"
            variant="secondary"
            [disabled]="busy()"
            (click)="cancelled.emit()"
          >
            {{ cancelLabel() }}
          </button>
          <button
            app-button
            type="button"
            [variant]="destructive() ? 'dark' : 'primary'"
            [loading]="busy()"
            [disabled]="confirmDisabled()"
            (click)="confirmed.emit()"
          >
            {{ confirmLabel() }}
          </button>
        </footer>
      </div>
    </dialog>
  `,
  styles: `
    dialog {
      width: min(480px, calc(100vw - 32px));
      padding: 0;
      color: var(--text-1);
      background: var(--surface-card);
      border: 0;
      border-radius: var(--radius-modal);
    }
    dialog.largo {
      width: min(640px, calc(100vw - 32px));
    }
    dialog::backdrop {
      background: var(--scrim);
    }
    .corpo {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding: var(--space-6);
    }
    header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: var(--space-4);
    }
    h2 {
      margin: 0;
      font-family: var(--font-display);
      font-size: 30px;
      font-weight: 900;
      line-height: 1.1;
      letter-spacing: -0.045em;
    }
    h2 span {
      color: var(--accent);
    }
    .fechar {
      display: grid;
      flex: none;
      place-items: center;
      width: 40px;
      height: 40px;
      padding: 0;
      color: inherit;
      background: var(--bg-page);
      border: 0;
      border-radius: 50%;
      cursor: pointer;
    }
    .texto {
      font-size: var(--type-ui);
      line-height: 1.5;
    }
    footer {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 10px;
    }
    @media (max-width: 599.98px) {
      dialog {
        width: 100%;
        max-width: 100%;
        margin: auto 0 0;
        border-radius: var(--radius-modal) var(--radius-modal) 0 0;
        animation: sobe var(--duration-base) ease-out;
      }
    }
    @keyframes sobe {
      from {
        transform: translateY(100%);
      }
    }
  `,
})
export class DialogComponent {
  readonly open = input(false);
  readonly title = input.required<string>();
  readonly confirmLabel = input.required<string>();
  readonly cancelLabel = input('Voltar');
  readonly destructive = input(false);
  // Mais largo (640px) para conteudo em duas colunas, como um formulario curto.
  readonly wide = input(false);
  // Confirmar fica inativo ate a pessoa fazer o que o dialogo pede (ex.: digitar o nome); "busy" = a
  // acao esta em andamento (confirmar mostra o carregando e Voltar fica inativo).
  readonly confirmDisabled = input(false);
  readonly busy = input(false);
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();

  protected readonly tituloId = `dialogo-titulo-${proximoId++}`;
  protected readonly fechar = X;
  private readonly caixa = viewChild.required<ElementRef<HTMLDialogElement>>('caixa');

  constructor() {
    effect(() => {
      const caixa = this.caixa().nativeElement;
      if (this.open() && !caixa.open) caixa.showModal();
      else if (!this.open() && caixa.open) caixa.close();
    });
  }

  protected pedirFechar(evento: Event): void {
    evento.preventDefault();
    this.cancelled.emit();
  }
}
