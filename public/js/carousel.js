// Carrosséis da página inicial: rolagem horizontal com botões ‹ ›
// e arrastar com o mouse. Um carrossel para cada profissão com vagas.
(function () {
  document.querySelectorAll('.carousel').forEach(function (track) {
    const block = track.closest('.carousel-block');
    const buttons = block ? block.querySelectorAll('.carousel-btn') : [];

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const dir = Number(btn.dataset.dir || 1);
        const item = track.querySelector('.carousel-item');
        const step = item ? item.offsetWidth + 14 : 320;
        track.scrollBy({ left: dir * step * 2, behavior: 'smooth' });
      });
    });

    // Arrastar com o mouse (desktop)
    let isDown = false, startX = 0, startScroll = 0;
    track.addEventListener('mousedown', function (e) {
      isDown = true; startX = e.pageX; startScroll = track.scrollLeft;
      track.style.cursor = 'grabbing';
    });
    ['mouseleave', 'mouseup'].forEach(function (ev) {
      track.addEventListener(ev, function () { isDown = false; track.style.cursor = ''; });
    });
    track.addEventListener('mousemove', function (e) {
      if (!isDown) return;
      e.preventDefault();
      track.scrollLeft = startScroll - (e.pageX - startX) * 1.4;
    });
  });
})();
