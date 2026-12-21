import { Component, input } from '@angular/core';

export type StatusShape =
  | 'ring'
  | 'dashed'
  | 'accent'
  | 'filled'
  | 'square'
  | 'square-outline'
  | 'ring-bold'
  | 'dash'
  | 'muted';

// Etiqueta de status por forma (brandbook, "Etiquetas de status"): ponto de 9px + texto, para o sentido
// nunca depender so da cor. Contorno = esperando alguem; tracejado = ainda nao existe; azul = pede acao;
// preto = pronto; quadrado = encerrado; quadrado vazado = problema; anel = em transito; traco = cancelado;
// cinza = fora do ar. Cada produto escolhe o nome (o texto projetado).
@Component({
  selector: 'app-status-dot',
  template: `<i class="forma" aria-hidden="true"></i><ng-content />`,
  host: { '[attr.data-shape]': 'shape()' },
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 14px;
      font-size: var(--type-ui-sm);
      font-weight: 700;
      color: var(--text-1);
      white-space: nowrap;
      background: var(--status-bg, var(--surface-card));
      border-radius: var(--radius-pill);
    }
    .forma {
      display: inline-block;
      flex: none;
      box-sizing: border-box;
      width: var(--dot-status);
      height: var(--dot-status);
      border-radius: 50%;
    }
    :host([data-shape='ring']) .forma {
      border: 1.5px solid var(--status-outline);
    }
    :host([data-shape='dashed']) .forma {
      border: 1.5px dashed var(--status-outline);
    }
    :host([data-shape='accent']) .forma {
      background: var(--status-accent);
    }
    :host([data-shape='filled']) .forma {
      background: var(--status-filled);
    }
    :host([data-shape='square']) .forma {
      background: var(--status-filled);
      border-radius: 2px;
    }
    :host([data-shape='square-outline']) .forma {
      background: var(--praxis-white);
      border: 2px solid var(--status-filled);
      border-radius: 2px;
    }
    :host([data-shape='ring-bold']) .forma {
      border: 2px solid var(--status-filled);
    }
    :host([data-shape='dash']) .forma {
      width: 11px;
      height: 2px;
      background: var(--status-outline);
      border-radius: 2px;
    }
    :host([data-shape='muted']) .forma {
      background: var(--status-muted);
    }
  `,
})
export class StatusDotComponent {
  readonly shape = input.required<StatusShape>();
}
