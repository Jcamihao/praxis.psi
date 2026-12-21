import { Component, booleanAttribute, input } from '@angular/core';

// Cartao (brandbook): branco, raio 20, sem sombra e sem borda. Hover (interactive) = contorno interno preto
// de 1,5px; selecionado = 2px; variante preta (dark) para painel de numeros.
@Component({
  selector: 'app-card',
  template: '<ng-content />',
  host: {
    '[class.interactive]': 'interactive()',
    '[class.selected]': 'selected()',
    '[class.dark]': 'dark()',
  },
  styles: `
    :host {
      display: block;
      padding: var(--space-6);
      color: var(--text-1);
      background: var(--surface-card);
      border-radius: var(--radius-card);
      transition: box-shadow var(--duration-fast) ease;
    }
    :host(.dark) {
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
    }
    :host(.interactive:hover) {
      box-shadow: var(--shadow-hover-outline);
    }
    :host(.selected),
    :host(.selected:hover) {
      box-shadow: var(--shadow-selected-outline);
    }
  `,
})
export class CardComponent {
  readonly interactive = input(false, { transform: booleanAttribute });
  readonly selected = input(false, { transform: booleanAttribute });
  readonly dark = input(false, { transform: booleanAttribute });
}
