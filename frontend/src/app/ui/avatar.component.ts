import { Component, computed, input } from '@angular/core';

const CORES = ['--avatar-1', '--avatar-2', '--avatar-3', '--avatar-4', '--avatar-5'];

// Avatar de iniciais (brandbook): cor pastel tirada do nome, entao a mesma pessoa tem sempre a mesma cor.
// Decorativo: o nome sempre aparece ao lado, por isso aria-hidden e iniciais em ::before (fora do
// textContent da linha ou celula onde ele entra). Tamanhos do manual: 34, 40 e 48.
@Component({
  selector: 'app-avatar',
  template: '',
  host: {
    'aria-hidden': 'true',
    '[attr.data-iniciais]': 'iniciais()',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
    '[style.font-size.px]': 'size() * 0.375',
    '[style.background]': 'cor()',
  },
  styles: `
    :host {
      display: inline-grid;
      flex: none;
      place-items: center;
      color: var(--text-1);
      font-weight: 500;
      line-height: 1;
      border-radius: 50%;
      user-select: none;
    }
    :host::before {
      content: attr(data-iniciais);
    }
  `,
})
export class AvatarComponent {
  readonly name = input.required<string>();
  readonly size = input(40);

  readonly iniciais = computed(() => {
    const partes = this.name().trim().split(/\s+/).filter(Boolean);
    const primeira = partes[0]?.[0] ?? '';
    const ultima = partes.length > 1 ? partes[partes.length - 1][0] : '';
    return (primeira + ultima).toUpperCase();
  });

  readonly cor = computed(() => {
    let soma = 0;
    for (const c of this.name()) soma = (soma * 31 + c.charCodeAt(0)) >>> 0;
    return `var(${CORES[soma % CORES.length]})`;
  });
}
