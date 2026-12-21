import { Component, input } from '@angular/core';

// Estado vazio (brandbook): cartao branco com uma frase grande e uma acao (botao projetado). A frase
// convida a agir ("Nenhuma admissao ainda. Crie a primeira.").
@Component({
  selector: 'app-empty-state',
  template: `<p class="frase">{{ message() }}</p>
    <ng-content />`,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 14px;
      padding: var(--space-6);
      background: var(--surface-card);
      border-radius: var(--radius-card);
    }
    .frase {
      margin: 0;
      font-family: var(--font-display);
      font-size: 26px;
      font-weight: 900;
      line-height: 1.05;
      letter-spacing: -0.045em;
    }
  `,
})
export class EmptyStateComponent {
  readonly message = input.required<string>();
}
