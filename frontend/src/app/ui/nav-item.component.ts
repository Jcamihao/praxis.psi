import { Component, input } from '@angular/core';
import { LucideAngularModule, LucideIconData } from 'lucide-angular';

// NavItem do menu lateral preto (brandbook, secao 15): icone 22,3px + rotulo 16,5px (proporcional ao menu de 240px, menos 3% a pedido do dono) projetado como conteudo
// (o lint de a11y enxerga o texto). Vai no proprio <a> (com routerLink) ou num <button>. O estado ativo vem
// de aria-current="page" (routerLinkActive + ariaCurrentWhenActive): azul com barra de 2px a esquerda.
@Component({
  selector: 'a[app-nav-item], button[app-nav-item]',
  imports: [LucideAngularModule],
  template: `<lucide-icon [img]="icon()" [size]="22.3" [strokeWidth]="2" /><span
      ><ng-content
    /></span>`,
  styles: `
    :host {
      position: relative;
      display: flex;
      align-items: center;
      gap: var(--space-3);
      width: 100%;
      min-height: 38.8px;
      padding: 0 0 0 calc(var(--space-4) * 0.97);
      font: inherit;
      font-size: calc(var(--type-ui-lg) * 0.97);
      font-weight: 400;
      color: var(--text-on-inverse);
      text-align: left;
      text-decoration: none;
      background: none;
      border: 0;
      border-radius: var(--radius-xs);
      cursor: pointer;
      transition: background-color var(--duration-fast) ease;
    }
    :host(:hover) {
      background: var(--surface-inverse-raised);
    }
    :host([aria-current='page']) {
      color: var(--accent);
      font-weight: 500;
    }
    :host([aria-current='page'])::before {
      content: '';
      position: absolute;
      top: 8px;
      bottom: 8px;
      left: 0;
      width: 2px;
      border-radius: 1px;
      background: var(--accent);
    }
    :host(:focus-visible) {
      outline-color: var(--focus-ring-inverse);
    }
    @media (max-width: 831.98px) {
      :host {
        min-height: var(--touch-min);
      }
    }
  `,
})
export class NavItemComponent {
  readonly icon = input.required<LucideIconData>();
}
