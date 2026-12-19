/* NORDFIT — resalta el día de hoy en la tabla de horario de contacto.html */
(function () {
  var d = new Date().getDay();
  document.querySelectorAll('.hours tr[data-days]').forEach(function (r) {
    if (r.dataset.days.split(',').indexOf(String(d)) > -1) r.classList.add('is-today');
  });
})();
