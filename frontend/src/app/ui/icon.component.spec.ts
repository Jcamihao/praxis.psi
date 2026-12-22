import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Plus } from 'lucide-angular';
import { IconComponent } from './icon.component';

@Component({
  imports: [IconComponent],
  template: `<app-icon [name]="plus" [size]="18" />`,
})
class Host {
  plus = Plus;
}

describe('IconComponent', () => {
  it('icone Lucide decorativo, traco 2 e tamanho pedido', async () => {
    const f = TestBed.createComponent(Host);
    await f.whenStable();
    const el = f.nativeElement.querySelector('app-icon') as HTMLElement;
    const svg = el.querySelector('svg') as SVGElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('width')).toBe('18');
    expect(svg.getAttribute('stroke-width')).toBe('2');
  });
});
