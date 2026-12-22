import { Component, input, model } from '@angular/core';
import { Search } from 'lucide-angular';
import { IconComponent } from './icon.component';

// Busca em pilula (brandbook): 46px, fundo branco, lupa de 16px. O nome acessivel vem de "label". Sem
// autocompletar, corretor nem maiuscula automatica: o que se busca pode ser nome de paciente.
@Component({
  selector: 'app-search-field',
  imports: [IconComponent],
  template: `
    <app-icon [name]="lupa" [size]="16" />
    <input
      type="search"
      [attr.aria-label]="label()"
      autocomplete="off"
      spellcheck="false"
      autocapitalize="off"
      [placeholder]="placeholder()"
      [value]="value()"
      (input)="value.set($any($event.target).value)"
    />
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-width: 260px;
      height: var(--control-md);
      padding: 0 var(--space-4);
      color: var(--text-2);
      background: var(--surface-card);
      border-radius: var(--radius-pill);
    }
    input {
      flex: 1;
      min-width: 0;
      font: inherit;
      font-size: var(--type-ui);
      color: var(--text-1);
      background: none;
      border: 0;
      outline: 0;
    }
    input::placeholder {
      color: var(--text-2);
    }
    :host(:focus-within) {
      outline: 3px solid var(--focus-ring);
      outline-offset: 2px;
    }
  `,
})
export class SearchFieldComponent {
  readonly label = input.required<string>();
  readonly placeholder = input('');
  readonly value = model('');
  protected readonly lupa = Search;
}
