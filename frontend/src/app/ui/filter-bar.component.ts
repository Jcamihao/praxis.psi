import { Component, input, model } from '@angular/core';

export interface FilterOption<T extends string> {
  valor: T;
  rotulo: string;
}

// Filtro em texto (brandbook, "Navegacao e listas"): Display Bold, barra azul de 3px no filtro ativo. O
// estado vive em aria-pressed, entao o ativo nao depende so da cor nem da barra. Inativo em cinza escuro
// (o cinza claro do manual nao chega a 4,5:1 sobre o fundo claro).
@Component({
  selector: 'app-filter-bar',
  template: `
    <div role="group" [attr.aria-label]="label()">
      @for (opcao of options(); track opcao.valor) {
        <button
          type="button"
          [attr.aria-pressed]="value() === opcao.valor"
          (click)="value.set(opcao.valor)"
        >
          {{ opcao.rotulo }}
        </button>
      }
    </div>
  `,
  styles: `
    div {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1) var(--space-6);
    }
    button {
      min-height: var(--touch-min);
      padding: var(--space-3) var(--space-1) var(--space-1);
      font-family: var(--font-display);
      font-size: var(--type-ui-lg);
      font-weight: 700;
      color: var(--text-2);
      background: none;
      border: 0;
      border-radius: 0;
      box-shadow: inset 0 3px 0 transparent;
      cursor: pointer;
    }
    button[aria-pressed='true'] {
      color: var(--text-1);
      box-shadow: inset 0 3px 0 var(--accent);
    }
  `,
})
export class FilterBarComponent<T extends string> {
  readonly label = input.required<string>();
  readonly options = input.required<readonly FilterOption<T>[]>();
  readonly value = model.required<T>();
}
