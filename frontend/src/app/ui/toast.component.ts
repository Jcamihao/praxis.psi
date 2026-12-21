import { Component, DestroyRef, OnInit, inject, input, output } from '@angular/core';

export const TOAST_DURATION_MS = 2400;

// Toast (brandbook): pilula preta com ponto azul, some em 2,4 s ("dismissed" avisa quem o hospeda). A unica
// sombra do sistema alem do menu. Anunciado a leitores de tela como status.
@Component({
  selector: 'app-toast',
  template: `<i aria-hidden="true"></i>{{ message() }}`,
  host: { role: 'status' },
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: var(--space-3) 18px;
      font-size: var(--type-ui-sm);
      color: var(--text-on-inverse);
      background: var(--bg-inverse);
      border-radius: var(--radius-pill);
      box-shadow: var(--shadow-toast);
    }
    i {
      width: 8px;
      height: 8px;
      background: var(--accent);
      border-radius: 50%;
    }
  `,
})
export class ToastComponent implements OnInit {
  readonly message = input.required<string>();
  readonly duration = input(TOAST_DURATION_MS);
  readonly dismissed = output<void>();

  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    const timer = setTimeout(() => this.dismissed.emit(), this.duration());
    this.destroyRef.onDestroy(() => clearTimeout(timer));
  }
}
