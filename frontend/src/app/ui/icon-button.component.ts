import { Component, input } from '@angular/core';
import { LucideIconData } from 'lucide-angular';
import { IconComponent } from './icon.component';

// IconButton: botao circular so com icone, 44px (alvo de toque minimo). Quem usa da o nome acessivel
// (aria-label) no proprio <button>. Tons: dark (preto), soft (cinza claro) e accent (azul, texto preto).
@Component({
  selector: 'button[app-icon-button]',
  imports: [IconComponent],
  template: `<app-icon [name]="icon()" [size]="20" />`,
  host: {
    '[attr.data-tone]': 'tone()',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
  },
  styles: `
    :host {
      display: inline-grid;
      flex: none;
      place-items: center;
      padding: 0;
      font: inherit;
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
      border: 0;
      border-radius: 50%;
      cursor: pointer;
      transition: opacity var(--duration-fast) ease;
    }
    :host(:hover) {
      opacity: 0.85;
    }
    :host([data-tone='soft']) {
      color: var(--text-1);
      background: var(--surface-sunken);
    }
    :host([data-tone='accent']) {
      color: var(--text-on-accent);
      background: var(--accent);
    }
  `,
})
export class IconButtonComponent {
  readonly icon = input.required<LucideIconData>();
  readonly tone = input<'dark' | 'soft' | 'accent'>('dark');
  readonly size = input(44);
}
