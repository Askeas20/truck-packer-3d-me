/**
 * Shared Case modal used by the Cases screen and Editor case browser shortcut.
 */

import { canonicalOrientationLock } from '../../core/orientation.js';
import { caseMassToUnit, parseCaseMass } from '../../core/cargo-canonical.js';
import { checkItemCodeAvailability } from '../../core/business-identity.js';
import { formatCaseModalNumber, formatCaseModalWeightNumber } from '../../core/utils/index.js';

export { canonicalOrientationLock, formatCaseModalNumber };

let caseFieldId = 0;

function createField(doc, label, type = 'text', placeholder = '', required = false) {
  const wrap = doc.createElement('div');
  wrap.className = 'field';

  const l = doc.createElement('label');
  l.className = 'label';
  l.textContent = required ? `${label} (required)` : label;

  const input = doc.createElement('input');
  input.className = 'input';
  input.type = type;
  input.placeholder = placeholder;
  input.id = `tp3d-case-field-${++caseFieldId}`;
  input.required = required;
  l.htmlFor = input.id;

  wrap.appendChild(l);
  wrap.appendChild(input);
  return { wrap, input };
}

function createIdentityField(doc, label, placeholder = '') {
  const field = createField(doc, label, 'text', placeholder, false);
  const error = doc.createElement('div');
  error.className = 'tp3d-field-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  error.id = `${field.input.id}-error`;
  field.input.setAttribute('aria-describedby', error.id);
  field.wrap.appendChild(error);
  field.input.addEventListener('input', () => {
    error.textContent = '';
    error.hidden = true;
    field.input.removeAttribute('aria-invalid');
  });
  return { ...field, error };
}

function setFieldError(field, message) {
  let error = field.error || field.wrap.querySelector('.tp3d-field-error');
  if (!error) {
    error = field.input.ownerDocument.createElement('div');
    error.className = 'tp3d-field-error';
    error.id = `${field.input.id}-error`;
    error.setAttribute('role', 'alert');
    field.wrap.appendChild(error);
    field.input.setAttribute('aria-describedby', error.id);
    field.input.addEventListener('input', () => setFieldError(field, ''));
  }
  error.textContent = message;
  error.hidden = !message;
  if (message) field.input.setAttribute('aria-invalid', 'true');
  else field.input.removeAttribute('aria-invalid');
}

function setIdentityFieldError(field, message) {
  field.error.textContent = message || '';
  field.error.hidden = !message;
  if (message) field.input.setAttribute('aria-invalid', 'true');
  else field.input.removeAttribute('aria-invalid');
}

function itemCodeErrorMessage(result) {
  const code = result && result.error && result.error.code;
  if (code === 'not_unique') return 'Item Code already in use.';
  if (code === 'too_long') return 'Item Code is too long.';
  if (code === 'control_character') return 'Item Code cannot contain line breaks or control characters.';
  return 'Item Code is invalid.';
}

function createSelectField(doc, UIComponents, label, options, value, help = '') {
  const wrap = doc.createElement('div');
  wrap.className = 'field';
  const l = doc.createElement('div');
  l.className = 'label';
  l.textContent = label;
  const select = UIComponents.createSelect({
    id: `tp3d-case-field-${++caseFieldId}`,
    label, value,
    options: options.map(([val, text]) => ({ value: val, label: text })),
  });
  wrap.appendChild(l);
  wrap.appendChild(select);
  if (help) {
    const h = doc.createElement('div');
    h.className = 'tp3d-cases-handling-help';
    h.textContent = help;
    wrap.appendChild(h);
  }
  return { wrap, select };
}

function createCheckRow(doc, text, checked, help = '') {
  const row = doc.createElement('label');
  row.classList.add('tp3d-cases-flip-row');
  row.classList.add('tp3d-grid-span-full');
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  const span = doc.createElement('span');
  span.textContent = text;
  row.appendChild(input);
  row.appendChild(span);
  if (help) {
    const h = doc.createElement('div');
    h.className = 'tp3d-cases-handling-help';
    h.textContent = help;
    row.appendChild(h);
  }
  return { row, input };
}

// Quiet section caption for the grouped New/Edit Case layout. Layout only: it
// spans the modal grid and carries no field, handler, or value. The visible
// uppercase treatment comes from CSS, so the text stays sentence-cased here.
function createSectionCaption(doc, text) {
  const caption = doc.createElement('div');
  caption.className = 'tp3d-cases-modal-caption tp3d-grid-span-full';
  caption.textContent = text;
  return caption;
}

function normalizeCaseModalColor(value, fallback = '#9ca3af') {
  const raw = String(value || '').trim();
  const six = raw.match(/^#?([0-9a-f]{6})$/i);
  if (six) return `#${six[1].toLowerCase()}`;
  const three = raw.match(/^#?([0-9a-f]{3})$/i);
  if (three) {
    const expanded = three[1]
      .split('')
      .map(ch => ch + ch)
      .join('');
    return `#${expanded.toLowerCase()}`;
  }
  return fallback;
}

function normalizeCategoryKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

export function openCaseModal({
  existing = null,
  Utils,
  UIComponents,
  PreferencesManager,
  CaseLibrary,
  CategoryService,
  PackLibrary,
  onSaved,
  beforeMutate = null,
  doc = document,
}) {
  const prefs = PreferencesManager.get();
  const lengthUnit = prefs.units.length;
  const weightUnit = prefs.units.weight;

  const now = Date.now();
  const isEdit = Boolean(existing);
  const initial = existing
    ? Utils.deepClone(existing)
    : {
        id: Utils.uuid(),
        name: '',
        itemCode: null,
        manufacturer: '',
        category: 'default',
        dimensions: { length: 48, width: 24, height: 24 },
        weight: null,
        floorOnly: false,
        stackSameOnly: false,
        notes: '',
        color: CategoryService.meta('default').color,
        createdAt: now,
        updatedAt: now,
      };

  const content = doc.createElement('div');
  content.classList.add('tp3d-cases-modal-grid-2col');

  const fName = createField(doc, 'Name', 'text', 'Line Array Case', true);
  fName.input.value = initial.name || '';

  const fItemCode = createIdentityField(doc, 'Item Code', 'Optional operational reference');
  fItemCode.input.value = initial.itemCode || '';

  const fMfg = createField(doc, 'Manufacturer', 'text', 'L-Acoustics', false);
  fMfg.input.value = initial.manufacturer || '';

  const catWrap = doc.createElement('div');
  catWrap.className = 'field';
  catWrap.classList.add('tp3d-grid-span-full');
  // Layout only: lets the existing category selector row and the new-category
  // creator row sit inline as one Category control area (see main.css).
  catWrap.classList.add('tp3d-cases-category-controls');
  // The Category label doubles as the section caption (same quiet treatment as
  // Identity / Dimensions & Weight / Instructions), so no extra heading is added.
  const catLabel = doc.createElement('div');
  catLabel.className = 'label tp3d-cases-modal-caption';
  catLabel.textContent = 'Category';
  const catRow = doc.createElement('div');
  catRow.classList.add('tp3d-cases-cat-row');
  const catColorSwatch = doc.createElement('label');
  catColorSwatch.classList.add('tp3d-cases-cat-swatch');
  catColorSwatch.setAttribute('aria-label', 'Category color');
  catColorSwatch.setAttribute('title', 'Category color');
  const catColorInput = doc.createElement('input');
  catColorInput.type = 'color';
  catColorInput.className = 'tp3d-cases-cat-color-input';
  catColorInput.setAttribute('aria-label', 'Category color');
  catColorSwatch.appendChild(catColorInput);
  const catSelect = UIComponents.createSelect({ label: 'Category', options: [], className: 'tp3d-flex-1' });
  let catOptions = [];
  const getCategoryOptions = () => {
    const options = CategoryService.listWithCounts(CaseLibrary.getCases());
    const currentKey = normalizeCategoryKey(initial.category || 'default') || 'default';
    if (currentKey && !options.some(c => c.key === currentKey)) {
      options.push(CategoryService.meta(currentKey));
    }
    return options;
  };
  const findDuplicateCategory = (name, excludeKey = '') => {
    const nextKey = normalizeCategoryKey(name);
    const excluded = normalizeCategoryKey(excludeKey);
    if (!nextKey) return null;
    return getCategoryOptions().find(c => c.key !== excluded && normalizeCategoryKey(c.name || c.key) === nextKey);
  };
  const populateCategorySelect = selectedKey => {
    const desiredKey = normalizeCategoryKey(selectedKey || initial.category || 'default') || 'default';
    catOptions = getCategoryOptions();
    catSelect.setOptions(catOptions.map(c => ({
      value: c.key, label: c.name || CategoryService.meta(c.key).name,
    })));
    catSelect.value = catOptions.some(c => c.key === desiredKey) ? desiredKey : 'default';
  };
  populateCategorySelect(initial.category);
  const updateSwatch = () => {
    const meta = catOptions.find(c => c.key === catSelect.value) || CategoryService.meta(catSelect.value || 'default');
    const nextColor = normalizeCaseModalColor(meta.color, '#9ca3af');
    catColorInput.value = nextColor;
    catColorSwatch.style.background = nextColor;
  };
  catSelect.addEventListener('change', updateSwatch);
  catColorInput.addEventListener('input', () => {
    catColorSwatch.style.background = normalizeCaseModalColor(catColorInput.value, '#9ca3af');
  });
  updateSwatch();

  // Compact "+ New" trigger: keeps the default Category row to a single line
  // (swatch + select + trigger) instead of always showing the creator fields.
  const newCatToggle = doc.createElement('button');
  newCatToggle.type = 'button';
  newCatToggle.className = 'btn btn-sm btn-primary tp3d-cases-new-category-trigger';
  newCatToggle.innerHTML = '<i class="fa-solid fa-plus"></i> New';
  newCatToggle.setAttribute('aria-label', 'Add new category');
  const DEFAULT_NEW_CATEGORY_COLOR = '#ff9f1c';

  catRow.appendChild(catColorSwatch);
  catRow.appendChild(catSelect);
  catRow.appendChild(newCatToggle);
  catWrap.appendChild(catLabel);
  catWrap.appendChild(catRow);

  const catCreateRow = doc.createElement('div');
  catCreateRow.classList.add('tp3d-cases-new-category-row');
  catCreateRow.hidden = true;
  const newCatColorSwatch = doc.createElement('label');
  newCatColorSwatch.classList.add('tp3d-cases-cat-swatch');
  newCatColorSwatch.setAttribute('aria-label', 'New category color');
  newCatColorSwatch.setAttribute('title', 'New category color');
  const newCatColor = doc.createElement('input');
  newCatColor.type = 'color';
  newCatColor.className = 'tp3d-cases-cat-color-input';
  newCatColor.setAttribute('aria-label', 'New category color');
  newCatColor.value = DEFAULT_NEW_CATEGORY_COLOR;
  newCatColorSwatch.style.background = newCatColor.value;
  newCatColorSwatch.appendChild(newCatColor);
  const newCatName = doc.createElement('input');
  newCatName.type = 'text';
  newCatName.className = 'input';
  newCatName.placeholder = 'Category name';
  newCatName.setAttribute('aria-label', 'New category name');
  const newCatSave = doc.createElement('button');
  newCatSave.type = 'button';
  newCatSave.className = 'btn btn-sm btn-primary';
  newCatSave.innerHTML = '<i class="fa-solid fa-plus"></i> Add';
  newCatSave.setAttribute('aria-label', 'Add category');
  const newCatCancel = doc.createElement('button');
  newCatCancel.type = 'button';
  newCatCancel.className = 'btn btn-sm';
  newCatCancel.textContent = 'Cancel';
  newCatCancel.setAttribute('aria-label', 'Cancel new category');
  const newCatActions = doc.createElement('div');
  newCatActions.classList.add('tp3d-cases-new-category-actions');
  newCatActions.appendChild(newCatSave);
  newCatActions.appendChild(newCatCancel);
  catCreateRow.appendChild(newCatColorSwatch);
  catCreateRow.appendChild(newCatName);
  catCreateRow.appendChild(newCatActions);
  newCatColor.addEventListener('input', () => {
    newCatColorSwatch.style.background = normalizeCaseModalColor(newCatColor.value, DEFAULT_NEW_CATEGORY_COLOR);
  });

  const resetNewCategoryDraft = () => {
    newCatName.value = '';
    newCatColor.value = DEFAULT_NEW_CATEGORY_COLOR;
    newCatColorSwatch.style.background = newCatColor.value;
  };

  /** @param {HTMLElement} [focusEl] */
  const collapseNewCategoryCreator = (focusEl = newCatToggle) => {
    catCreateRow.hidden = true;
    newCatToggle.hidden = false;
    resetNewCategoryDraft();
    if (focusEl && typeof focusEl.focus === 'function') focusEl.focus();
  };
  const expandNewCategoryCreator = () => {
    catCreateRow.hidden = false;
    newCatToggle.hidden = true;
    newCatName.focus();
  };
  newCatToggle.addEventListener('click', expandNewCategoryCreator);
  newCatCancel.addEventListener('click', () => collapseNewCategoryCreator(newCatToggle));

  newCatSave.addEventListener('click', () => {
    const nextName = String(newCatName.value || '').trim();
    if (!nextName) {
      UIComponents.showToast('Category name is required', 'warning');
      newCatName.focus();
      return;
    }
    const duplicate = findDuplicateCategory(nextName);
    if (duplicate) {
      UIComponents.showToast(`Category "${duplicate.name}" already exists. Select it from the list.`, 'warning');
      catSelect.value = duplicate.key;
      updateSwatch();
      newCatName.focus();
      return;
    }
    if (typeof beforeMutate === 'function' && beforeMutate() === false) return;
    const next = CategoryService.upsert({ name: nextName, color: newCatColor.value });
    populateCategorySelect(next.key);
    updateSwatch();
    collapseNewCategoryCreator(catSelect);
    UIComponents.showToast(`Created "${next.name}"`, 'success');
  });
  catWrap.appendChild(catCreateRow);

  const fL = createField(doc, `Length (${lengthUnit})`, 'number', '', true);
  const fW = createField(doc, `Width (${lengthUnit})`, 'number', '', true);
  const fH = createField(doc, `Height (${lengthUnit})`, 'number', '', true);
  fL.input.value = formatCaseModalNumber(Utils.inchesToUnit(initial.dimensions.length, lengthUnit), lengthUnit);
  fW.input.value = formatCaseModalNumber(Utils.inchesToUnit(initial.dimensions.width, lengthUnit), lengthUnit);
  fH.input.value = formatCaseModalNumber(Utils.inchesToUnit(initial.dimensions.height, lengthUnit), lengthUnit);

  const fWeight = createField(doc, `Weight (${weightUnit})`, 'number', '', false);
  fWeight.input.step = 'any';
  const weightValue = caseMassToUnit(initial.weight, weightUnit);
  fWeight.input.value = weightValue.valid
    ? formatCaseModalWeightNumber(weightValue.value)
    : String(initial.weight ?? '');

  // ── Handling Rules (collapsed) ──────────────────────────────────────────
  const handling = doc.createElement('details');
  handling.className = 'field tp3d-grid-span-full tp3d-cases-handling';
  const handlingSummary = doc.createElement('summary');
  handlingSummary.textContent = 'Handling Rules';
  handling.appendChild(handlingSummary);

  const orient = createSelectField(doc, UIComponents, 'Orientation', [
    ['any', 'Any direction'],
    ['upright', 'Keep upright'],
    ['onSide', 'Place on side'],
  ], canonicalOrientationLock(initial.orientationLock),
    'Limits which orientations AutoPack and manual rotation may use. ' +
    'Upright keeps the authored top facing up and allows turns. ' +
    'On side requires a side face down, never the authored top or bottom.');

  const noTopRow = createCheckRow(doc, 'Do not place cargo on top',
    initial.noStackOnTop === true || initial.stackable === false,
    'Nothing may be stacked directly on this item.');
  const noTop = noTopRow.input;

  const floorOnlyRow = createCheckRow(
    doc,
    'Floor only (must sit on truck floor)',
    initial.floorOnly === true,
    'This case may only be placed directly on the truck floor, never on top of another item.'
  );
  const floorOnly = floorOnlyRow.input;

  const stackSameOnlyRow = createCheckRow(
    doc,
    'Stack same type only',
    initial.stackSameOnly === true,
    'This case may only be stacked on top of the exact same case type.'
  );
  const stackSameOnly = stackSameOnlyRow.input;

  const fMaxStack = createField(doc, 'Max items directly on top (0 = no limit)', 'number', '', false);
  fMaxStack.input.min = '0';
  fMaxStack.input.step = '1';
  fMaxStack.input.value = String(Math.max(0, parseInt(initial.maxStackCount, 10) || 0));

  const palletRow = createCheckRow(doc, 'Treat as pallet / load base',
    initial.isPallet === true,
    'Allows heavier items to rest on this base. Does not enforce a weight limit.');
  const pallet = palletRow.input;

  const fPalletWarn = createField(doc, 'Max load — warning only', 'number', '', false);
  fPalletWarn.input.min = '0';
  fPalletWarn.input.step = '1';
  fPalletWarn.input.value = String(Math.max(0, Number(initial.maxPalletWeight) || 0));
  const palletWarnHelp = doc.createElement('div');
  palletWarnHelp.className = 'tp3d-cases-handling-help';
  palletWarnHelp.textContent = 'Warns if stacked weight exceeds this. It does not block AutoPack.';
  fPalletWarn.wrap.appendChild(palletWarnHelp);

  const maxStackNote = doc.createElement('div');
  maxStackNote.className = 'tp3d-cases-handling-help';
  maxStackNote.textContent =
    'Disabled while “Do not place cargo on top” is on. The saved value is kept and applies again when that option is off.';
  fMaxStack.wrap.appendChild(maxStackNote);

  const palletNoTopNote = doc.createElement('div');
  palletNoTopNote.className = 'tp3d-cases-handling-help';
  palletNoTopNote.textContent =
    'This pallet is marked “No top load,” so AutoPack will not place cargo on it.';

  const lane = createSelectField(doc, UIComponents, 'Long-item lane', [
    ['auto', 'Automatic'],
    ['always', 'Always'],
    ['never', 'Never'],
  ], initial.laneItem === true ? 'always' : initial.laneItem === false ? 'never' : 'auto', 'Prefer a lengthwise lane for long items. AutoPack may still place them normally if no lane fits.');

  const priority = createSelectField(doc, UIComponents, 'Packing priority (tie-breaker)', [
    ['-1', 'Low'],
    ['0', 'Normal'],
    ['1', 'High'],
  ], String(Number(initial.loadPriority) > 0 ? 1 : Number(initial.loadPriority) < 0 ? -1 : 0), 'Nudges the order among similar items. Fit and hard rules still win.');

  const applyNoTopDep = () => {
    fMaxStack.input.disabled = noTop.checked;
    maxStackNote.style.display = noTop.checked ? '' : 'none';
    palletNoTopNote.style.display = noTop.checked && pallet.checked ? '' : 'none';
  };
  const applyPalletDep = () => {
    fPalletWarn.wrap.style.display = pallet.checked ? '' : 'none';
    palletNoTopNote.style.display = noTop.checked && pallet.checked ? '' : 'none';
  };
  noTop.addEventListener('change', applyNoTopDep);
  pallet.addEventListener('change', applyPalletDep);
  applyNoTopDep();
  applyPalletDep();

  handling.appendChild(orient.wrap);
  handling.appendChild(noTopRow.row);
  handling.appendChild(floorOnlyRow.row);
  handling.appendChild(stackSameOnlyRow.row);
  handling.appendChild(fMaxStack.wrap);
  handling.appendChild(palletRow.row);
  handling.appendChild(fPalletWarn.wrap);
  handling.appendChild(palletNoTopNote);
  handling.appendChild(lane.wrap);
  handling.appendChild(priority.wrap);

  const notesWrap = doc.createElement('div');
  notesWrap.className = 'field';
  notesWrap.classList.add('tp3d-grid-span-full');
  const notesLabel = doc.createElement('label');
  notesLabel.className = 'label';
  notesLabel.textContent = 'Case Instructions/Notes';
  const notes = doc.createElement('textarea');
  notes.className = 'input';
  notes.id = `tp3d-case-field-${++caseFieldId}`;
  notesLabel.htmlFor = notes.id;
  notes.classList.add('tp3d-textarea-minh-60');
  notes.value = initial.notes || '';
  notesWrap.appendChild(notesLabel);
  notesWrap.appendChild(notes);

  content.appendChild(createSectionCaption(doc, 'Identity'));
  content.appendChild(fName.wrap);
  content.appendChild(fItemCode.wrap);
  content.appendChild(fMfg.wrap);
  content.appendChild(catWrap);
  content.appendChild(createSectionCaption(doc, 'Dimensions & Weight'));
  content.appendChild(fL.wrap);
  content.appendChild(fW.wrap);
  content.appendChild(fH.wrap);
  content.appendChild(fWeight.wrap);
  content.appendChild(handling);
  content.appendChild(createSectionCaption(doc, 'Instructions'));
  content.appendChild(notesWrap);

  UIComponents.showModal({
    title: isEdit ? 'Edit Case' : 'New Case',
    content,
    actions: [
      { label: 'Cancel' },
      {
        label: 'Save',
        variant: 'primary',
        onClick: () => {
          const name = String(fName.input.value || '').trim();
          if (!name) {
            setFieldError(fName, 'Name is required.');
            fName.input.focus();
            return false;
          }
          const itemCodeResult = checkItemCodeAvailability(
            fItemCode.input.value,
            CaseLibrary.getCases(),
            { excludeId: initial.id }
          );
          if (!itemCodeResult.ok) {
            setIdentityFieldError(fItemCode, itemCodeErrorMessage(itemCodeResult));
            fItemCode.input.focus();
            return false;
          }
          const length = Utils.unitToInches(Number(fL.input.value) || 0, lengthUnit);
          const width = Utils.unitToInches(Number(fW.input.value) || 0, lengthUnit);
          const height = Utils.unitToInches(Number(fH.input.value) || 0, lengthUnit);
          if (length <= 0 || width <= 0 || height <= 0) {
            const invalid = length <= 0 ? fL : width <= 0 ? fW : fH;
            setFieldError(invalid, 'Enter a value greater than zero.');
            invalid.input.focus();
            return false;
          }
          const mass = parseCaseMass(fWeight.input.value, { unit: weightUnit });
          if (fWeight.input.validity?.badInput || !mass.valid) {
            setFieldError(fWeight, 'Weight must be positive and within the supported range, or left blank.');
            fWeight.input.focus();
            return false;
          }
          const categoryKey = String(catSelect.value || 'default');
          const catMeta = catOptions.find(c => c.key === categoryKey) || CategoryService.meta(categoryKey);
          const categoryColor = normalizeCaseModalColor(catColorInput.value, catMeta.color || '#ff9f1c');
          const orientationLock = canonicalOrientationLock(orient.select.value);
          const laneValue = lane.select.value === 'always' ? true : lane.select.value === 'never' ? false : null;
          const priorityValue = priority.select.value === '1' ? 1 : priority.select.value === '-1' ? -1 : 0;
          const noTopChecked = Boolean(noTop.checked);
          const caseData = {
            ...initial,
            name,
            itemCode: itemCodeResult.value,
            manufacturer: String(fMfg.input.value || '').trim(),
            category: categoryKey,
            dimensions: { length, width, height },
            weight: mass.value,
            orientationLock,
            noStackOnTop: noTopChecked,
            stackable: noTopChecked ? initial.stackable !== false : true,
            floorOnly: Boolean(floorOnly.checked),
            stackSameOnly: Boolean(stackSameOnly.checked),
            maxStackCount: Math.max(0, parseInt(fMaxStack.input.value, 10) || 0),
            isPallet: Boolean(pallet.checked),
            maxPalletWeight: pallet.checked ? Math.max(0, Number(fPalletWarn.input.value) || 0) : (Math.max(0, Number(initial.maxPalletWeight) || 0)),
            laneItem: laneValue,
            loadPriority: priorityValue,
            notes: String(notes.value || '').trim(),
            color: categoryColor,
          };
          delete caseData.canFlip;
          if (typeof beforeMutate === 'function' && beforeMutate() === false) return false;
          PackLibrary.commitCaseHandlingRuleChange(
            caseData,
            { key: categoryKey, name: catMeta.name, color: categoryColor },
            { lengthUnit, weightUnit }
          );
          UIComponents.showToast('Case saved', 'success');
          if (typeof onSaved === 'function') onSaved(caseData);
          return true;
        },
      },
    ],
  });
}
