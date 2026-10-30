import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import './landing.css';

// Point people without WebGPU at a browser that has it, before they click through.
if (!('gpu' in navigator)) {
  const fine = document.querySelector('.hero .fine');
  if (fine) {
    fine.textContent = 'This browser does not support WebGPU yet. Open this page in Chrome or Edge 113 or newer to use Mapsmith.';
    fine.classList.add('warn');
  }
}
