import { Component, booleanAttribute, input } from '@angular/core';

// Esqueleto (brandbook): bloco cinza no formato do conteudo final, raio 6, sem brilho animado.
@Component({
  selector: 'app-skeleton',
  template: '',
  host: {
    'aria-hidden': 'true',
    '[style.width]': 'width()',
    '[style.height]': 'height()',
    '[class.soft]': 'soft()',
  },
  styles: `
    :host {
      display: block;
      background: var(--surface-skeleton);
      border-radius: var(--radius-xs);
    }
    :host(.soft) {
      background: var(--surface-sunken);
    }
  `,
})
export class SkeletonComponent {
  readonly width = input('100%');
  readonly height = input('16px');
  readonly soft = input(false, { transform: booleanAttribute });
}
