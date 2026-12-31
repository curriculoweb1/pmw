// Seletor de várias profissões do prestador (cadastro e perfil).
// Cada profissão vira um "chip" com um input hidden name="profession_ids".
// As opções já escolhidas ficam desabilitadas no select para não repetir.
(function () {
  document.querySelectorAll('.prof-picker').forEach(function (picker) {
    const select = picker.querySelector('.prof-picker-select');
    const addBtn = picker.querySelector('[data-add-profession]');
    const list = picker.querySelector('[data-selected-list]');
    const inputName = picker.dataset.inputName || 'profession_ids';

    function refreshButton() {
      addBtn.disabled = !select.value;
    }

    function findOption(value) {
      return Array.prototype.slice.call(select.options)
        .find(function (o) { return o.value === value; });
    }

    function addProfession() {
      const value = select.value;
      if (!value) return;
      const option = select.options[select.selectedIndex];
      if (!option || option.disabled) return;

      const li = document.createElement('li');
      li.className = 'prof-chip';
      li.dataset.id = value;

      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = inputName;
      input.value = value;

      const label = document.createElement('span');
      label.textContent = option.textContent;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'prof-chip-remove';
      remove.setAttribute('data-remove-profession', '');
      remove.setAttribute('aria-label', 'Remover ' + option.textContent);
      remove.textContent = '×';

      li.append(input, label, remove);
      list.appendChild(li);

      option.disabled = true;
      option.selected = false;
      select.value = '';
      refreshButton();
    }

    addBtn.addEventListener('click', addProfession);
    select.addEventListener('change', refreshButton);

    list.addEventListener('click', function (event) {
      const button = event.target.closest('[data-remove-profession]');
      if (!button) return;
      const chip = button.closest('.prof-chip');
      if (!chip) return;
      const option = findOption(chip.dataset.id);
      if (option) option.disabled = false;
      chip.remove();
    });

    refreshButton();
  });
})();
