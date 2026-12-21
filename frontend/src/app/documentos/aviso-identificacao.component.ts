import { Component, computed, input, output, signal } from '@angular/core';
import { TipoDado } from '../core/dados-identificaveis';
import { ButtonComponent } from '../ui/button.component';
import { NoticeComponent } from '../ui/notice.component';

// Aviso do item 13: mostra so o TIPO do dado achado (nunca o trecho), nao bloqueia nada e pode
// ser dispensado. A regiao polite fica sempre no DOM para o leitor de tela anunciar a mudanca.
// Dispensar vale para os tipos que estao na tela agora; tipo novo avisa de novo.
@Component({
  selector: 'app-aviso-identificacao',
  imports: [ButtonComponent, NoticeComponent],
  template: `
    <div aria-live="polite">
      @if (visiveis().length) {
        <app-notice tone="serious" data-teste="aviso-identificacao">
          <div class="aviso">
            <p>
              Este texto parece ter dado que identifica o paciente ({{ lista() }}). Considere
              remover.
            </p>
            <button
              app-button
              type="button"
              variant="secondary"
              onDark
              [size]="40"
              (click)="dispensar()"
            >
              Dispensar
            </button>
          </div>
        </app-notice>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .aviso {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-3) var(--space-5);
    }
    p {
      flex: 1 1 14rem;
      margin: 0;
    }
  `,
})
export class AvisoIdentificacaoComponent {
  readonly tipos = input.required<readonly TipoDado[]>();
  // Avisa a pagina: o botao some ao dispensar, entao ela devolve o foco ao campo.
  readonly dispensado = output<void>();
  private readonly dispensados = signal<readonly TipoDado[]>([]);
  readonly visiveis = computed(() => this.tipos().filter((t) => !this.dispensados().includes(t)));
  readonly lista = computed(() => this.visiveis().join(', '));

  dispensar(): void {
    this.dispensados.set([...this.dispensados(), ...this.visiveis()]);
    this.dispensado.emit();
  }
}
