import { Component } from '@angular/core';

// Logo/lockup (manual de marca): "praxis" + ponto azul na linha de base + "psi", minusculas em Red Hat
// Display Black, espacamento justo e sem ponto final depois do sufixo. O tamanho vem de quem usa
// (font-size herdado). Para leitor de tela e copia o texto continua "praxis.psi".
@Component({
  selector: 'app-wordmark',
  template: `praxis<span class="ponto">.</span>psi`,
  styles: `
    :host {
      font-family: var(--font-display);
      font-weight: 900;
      letter-spacing: -0.05em;
      text-transform: lowercase;
    }
    .ponto {
      color: var(--accent);
    }
  `,
})
export class WordmarkComponent {}
