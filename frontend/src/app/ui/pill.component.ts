import { Component, booleanAttribute, input } from '@angular/core';

export type PillTone = 'pink' | 'blue' | 'yellow' | 'periwinkle' | 'sand' | 'olive';

// Etiqueta pastel (brandbook, "Etiquetas, avisos e avatares em pastel"): raio 6, fundo pastel e texto
// preto; tracejada (sem fundo) quando o item ainda nao existe. Pastel so em estado simples de tabela.
@Component({
  selector: 'app-pill',
  template: '<ng-content />',
  host: { '[attr.data-tone]': 'tone()', '[class.dashed]': 'dashed()' },
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      padding: var(--space-1) var(--space-2);
      color: var(--text-1);
      font-size: var(--type-ui-sm);
      font-weight: 500;
      white-space: nowrap;
      border-radius: var(--radius-xs);
    }
    :host([data-tone='pink']) {
      background: var(--pastel-pink);
    }
    :host([data-tone='blue']) {
      background: var(--pastel-blue);
    }
    :host([data-tone='yellow']) {
      background: var(--pastel-yellow);
    }
    :host([data-tone='periwinkle']) {
      background: var(--pastel-periwinkle);
    }
    :host([data-tone='sand']) {
      background: var(--pastel-sand);
    }
    :host([data-tone='olive']) {
      background: var(--pastel-olive);
    }
    :host(.dashed) {
      color: var(--text-2);
      background: transparent;
      border: 1px dashed var(--praxis-gray);
      border-radius: var(--radius-pill);
    }
  `,
})
export class PillComponent {
  readonly tone = input<PillTone>('pink');
  readonly dashed = input(false, { transform: booleanAttribute });
}
