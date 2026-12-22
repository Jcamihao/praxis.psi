import { Component, input } from '@angular/core';
import { LucideAngularModule, LucideIconData } from 'lucide-angular';

export type IconSize = 16 | 17 | 18 | 20 | 22;

// Icone Lucide do design system: traco 2, pontas arredondadas, decorativo (o texto ao lado diz o sentido).
// Tamanhos do manual: 16 no texto, 17-18 em botao, 22 em aba.
@Component({
  selector: 'app-icon',
  imports: [LucideAngularModule],
  template: `<lucide-icon [img]="name()" [size]="size()" [strokeWidth]="2" />`,
  host: { 'aria-hidden': 'true' },
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
  `,
})
export class IconComponent {
  readonly name = input.required<LucideIconData>();
  readonly size = input<IconSize>(16);
}
