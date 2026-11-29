'use strict';

globalThis.createReportReviewForms = function createReportReviewForms({
  clientState,
  elements,
  requestJson,
  forms,
  validAsqSourceFile,
  sourceMimeType,
  clearSession,
  showToast,
  formatProfileTimestamp,
  selectRecordWorkspaceView,
}) {
  const api = globalThis.createReportUploadClient({
    requestJson,
    sourceMimeType,
    csrf: () => clientState.csrfToken,
  });
  const doc = globalThis.document;
  const panels = {};
  const jobLabels = {
    queued: '等待解析',
    running: '正在解析',
    succeeded: '待核对',
    failed: '可手工录入',
    uncertain: '可手工录入',
  };

  function file(panel) {
    return clientState[panel.fileKey] ?? panel.source.files?.[0];
  }
  function canEdit(panel) {
    return (
      clientState.authenticated &&
      clientState[panel.prefix + 'CanEdit'] &&
      clientState[panel.prefix + 'LoadState'] === 'ready'
    );
  }
  function existingEdit(panel) {
    return (
      clientState[panel.prefix + 'EditingReport'] || clientState[panel.prefix + 'CorrectingReport']
    );
  }
  function status(panel, message) {
    panel.status.textContent = message;
  }
  function abortTimer(panel) {
    globalThis.clearTimeout(panel.timer);
    panel.timer = undefined;
    panel.poll?.abort();
    panel.poll = null;
  }
  function leave(kind) {
    const p = panels[kind];
    abortTimer(p);
    api.forget(p.documentType);
    p.active = null;
    p.attemptFile = null;
    p.edited.clear();
    p.checked.checked = false;
    for (const input of p.editor.querySelectorAll('[data-review-page]')) clearPageHint(input);
  }
  function clearPageHint(input) {
    if (!input.hasAttribute('data-review-page')) return;
    input.removeAttribute('title');
    input.removeAttribute('data-review-page');
  }
  function renderList(p) {
    p.list.replaceChildren();
    for (const row of p.rows) {
      const li = doc.createElement('li');
      const detail = doc.createElement('span');
      const deadline = row.reviewExpiresAt || row.ticketExpiresAt;
      const label =
        row.status === 'confirmed' ? (jobLabels[row.jobStatus] ?? '待核对') : '待确认上传';
      detail.textContent =
        label + ' · ' + formatProfileTimestamp(deadline) + ' 前处理 · ' + row.id.slice(-6);
      li.append(detail);
      for (const [action, label] of [
        ['open', row.status === 'confirmed' ? '打开核对' : '继续上传确认'],
        ['cancel', '取消收件'],
      ]) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'text-button';
        button.dataset.receiptId = row.id;
        button.dataset.receiptAction = action;
        button.textContent = label;
        li.append(button);
      }
      p.list.append(li);
    }
    if (p.loaded && !p.listFailed && !p.rows.length) {
      const empty = doc.createElement('li');
      empty.textContent = '暂无待处理收件。';
      p.list.append(empty);
    }
    update(p.kind);
  }
  function update(kind) {
    const p = panels[kind];
    if (!p) return;
    const can = canEdit(p);
    const enabled =
      api.available &&
      can &&
      !p.op &&
      !clientState.busy &&
      !clientState[p.prefix + 'Busy'] &&
      !(kind === 'asq' && clientState.asqOcrBusy);
    const local =
      (clientState.asqOcrProvider?.documentParsing?.selectedParser ??
        clientState.selectedDocumentParserId) === 'docling_local';
    const hasFile = validAsqSourceFile(file(p));
    if (p.attemptFile && p.attemptFile !== file(p) && !p.op) {
      api.forget(p.documentType);
      p.attemptFile = null;
    }
    p.upload.disabled = !enabled || !local || !hasFile || !!existingEdit(p) || !!p.active;
    p.refresh.disabled = !enabled || !!p.listRequest;
    p.upload.textContent = p.attemptFile && !p.active ? '重试后台上传' : '上传并后台预填';
    p.help.textContent = !api.available
      ? '本环境尚未配置报告直传。你可以使用下方的识别或手工录入。'
      : !local
        ? '后台预填使用本地 Docling。请管理员在报告解析设置中选用本地 Docling。'
        : '点击后会加密上传这份原件，由本地 Docling 解析。确认收件后可在 24 小时内回来核对并保存草稿。';
    for (const button of p.list.querySelectorAll('button'))
      button.disabled = !enabled || !!existingEdit(p);
    if (p.active) {
      p.source.disabled = true;
      p.analyze.disabled = true;
      if (!p.active.reviewVersion || p.active.unavailable) p.save.disabled = true;
      if (enabled) p.reset.textContent = '结束本次核对';
    } else if (p.attemptFile) {
      p.save.disabled = true;
    }
    if (enabled && !p.active && !existingEdit(p)) p.reset.textContent = p.resetText;
    if (can && api.available && p.view === 'import' && !p.loaded && !p.listRequest && !p.op)
      void refreshList(p);
  }

  async function refreshList(p, afterMutation = false) {
    if (!canEdit(p) || !api.available || (p.listRequest && !afterMutation)) return;
    p.listRequest?.abort();
    const attempt = new globalThis.AbortController();
    p.listRequest = attempt;
    p.refresh.disabled = true;
    try {
      const all = await api.list(attempt.signal);
      if (attempt.signal.aborted || p.listRequest !== attempt) return;
      if (!p.active && !p.attemptFile && !p.op && (!p.loaded || p.listFailed)) status(p, '');
      p.listFailed = false;
      p.rows = all.filter(
        (row) =>
          row.documentType === p.documentType &&
          ['issued', 'planned', 'confirmed'].includes(row.status),
      );
    } catch (error) {
      if (attempt.signal.aborted) return;
      if (error.status === 401) {
        clearSession(true);
        return;
      }
      p.rows = [];
      p.listFailed = true;
      status(p, '暂时无法读取收件。可以点击“刷新收件”重试。');
    } finally {
      if (p.listRequest === attempt) {
        p.listRequest = null;
        p.loaded = true;
        renderList(p);
      }
    }
  }
  function describeError(action, error) {
    if (error.status === 403) return '当前账号无权处理这份收件。';
    if (error.status === 404) return '收件已不可用。请刷新收件列表。';
    if (error.status === 429) return '操作过于频繁，请稍后重试。';
    if (error.status === 409 && action === 'save')
      return '核对版本或保存内容已变化。请刷新收件，再核对并保存；已填写的字段仍在表单中。';
    if (error.status === 409 && action === 'open')
      return '这份收件尚未确认。可在原页面重试后台上传，或取消收件后重新选择文件。';
    if (action === 'upload')
      return '后台上传未完成。请保留所选文件并重试；也可以刷新列表查看收件进度。';
    if (action === 'save')
      return '暂时无法确认保存结果。请保留当前表单，重试相同内容或查询已保存报告。';
    return '暂时无法处理收件。可以刷新后重试。';
  }
  async function perform(p, action, operation) {
    if (!canEdit(p) || p.op || existingEdit(p)) return;
    abortTimer(p);
    const controller = new globalThis.AbortController();
    p.op = controller;
    p.form.update();
    try {
      await operation(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) clearSession(true);
      else if (action === 'upload' && p.active)
        status(p, '原件已收件，暂时无法读取核对结果。请点“刷新收件”重试。');
      else status(p, describeError(action, error));
    } finally {
      if (p.op === controller) {
        p.op = null;
        p.form.update();
      }
    }
  }
  function scheduleReview(p) {
    abortTimer(p);
    const row = p.active;
    if (!row || !['queued', 'running'].includes(row.jobStatus) || p.view !== 'import') return;
    p.timer = globalThis.setTimeout(() => {
      if (
        doc.hidden ||
        clientState.adminRoutePath !== 'child/' + p.kind ||
        p.active?.id !== row.id ||
        p.view !== 'import'
      )
        return;
      const poll = new globalThis.AbortController();
      p.poll = poll;
      void readReview(p, row, poll.signal).catch((error) => {
        if (poll.signal.aborted) return;
        if (error.status === 401) clearSession(true);
        else status(p, '暂时无法读取解析进度。请点“刷新收件”重试。');
      });
    }, 5000);
  }

  function applyFields(p, review) {
    let applied = 0;
    for (const field of review.fields) {
      const input = p.form.control(field.path);
      if (!input || input.value !== '' || p.edited.has(input)) continue;
      input.value = String(field.value);
      input.classList.add('is-ocr-suggested');
      input.dataset.ocrSuggestion = 'true';
      if (field.page) {
        input.title = '原件第 ' + field.page + ' 页';
        input.dataset.reviewPage = String(field.page);
      }
      applied++;
    }
    return applied;
  }
  async function saved(p, reportId, signal) {
    const currentRoute = () => clientState.adminRoutePath === 'child/' + p.kind;
    p.form.reset('报告草稿已保存。');
    status(p, '草稿已保存，可在报告列表重新打开。');
    if (currentRoute() && p.view === 'import') selectRecordWorkspaceView(p.kind, 'library');
    showToast('报告草稿已保存。');
    p.loaded = false;
    p.rows = [];
    renderList(p);
    await p.form.load();
    signal.throwIfAborted();
    if (!currentRoute() || p.view !== 'library') return;
    const entry = Array.from(p.reportList.querySelectorAll('details[data-report-id]')).find(
      (details) => details.dataset.reportId === reportId,
    );
    if (entry) {
      entry.open = true;
      entry.querySelector('summary')?.focus({ preventScroll: true });
      entry.scrollIntoView({ block: 'nearest' });
    }
  }
  async function readReview(p, receipt, signal, switching = false) {
    const review = await api.review(receipt.id, signal);
    signal.throwIfAborted();
    if (
      review.documentType !== p.documentType ||
      review.id !== receipt.id ||
      review.reportId !== receipt.reportId ||
      !Number.isSafeInteger(review.reviewVersion) ||
      review.reviewVersion < 1 ||
      !Array.isArray(review.fields)
    )
      throw new Error('Unexpected review');
    if (review.status !== 'confirmed') {
      if (p.active?.id === receipt.id) p.active.unavailable = true;
      status(
        p,
        review.status === 'filed'
          ? '这份收件已保存。当前表单仍保留，可到报告列表查看已保存的草稿。'
          : '这份收件已取消或到期。可以结束核对，重新上传原件。',
      );
      p.form.update();
      await refreshList(p, true);
      return;
    }
    if (switching) p.form.reset('请对照原件核对收件。');
    const previous = p.active;
    p.active = { ...receipt, ...review };
    p.attemptFile = null;
    const applied = applyFields(p, review);
    if (!previous || previous.reviewVersion !== review.reviewVersion || applied)
      p.checked.checked = false;
    if (!file(p)) p.fileLabel.textContent = '原件已随这份收件保留。请打开手头的原报告，逐项核对。';
    const message =
      review.outcome === 'matched'
        ? '已读取 ' +
          review.fields.length +
          ' 项建议，填入 ' +
          applied +
          ' 个空栏。请核对后保存草稿。'
        : review.outcome === 'type_mismatch'
          ? '识别类型与所选报告不符。请核对原件，手工填写或取消收件。'
          : review.outcome === 'no_fields'
            ? '没有可预填的字段。可对照原件手工填写并保存草稿。'
            : ['failed', 'uncertain'].includes(review.jobStatus)
              ? '后台解析未完成。可对照原件手工填写并保存草稿。'
              : '已收到原件，正在等待解析结果。可离开页面，稍后从“我的待处理报告”继续。';
    status(p, message);
    p.formStatus.textContent = message;
    p.rows = p.rows.map((item) =>
      item.id === review.id ? { ...item, jobStatus: review.jobStatus } : item,
    );
    renderList(p);
    scheduleReview(p);
  }
  function upload(p) {
    const selected = file(p);
    if (p.upload.disabled || !validAsqSourceFile(selected)) return;
    void perform(p, 'upload', async (signal) => {
      p.attemptFile = selected;
      status(p, '正在加密上传并确认收件…');
      const receipt = await api.upload(selected, p.documentType, signal);
      signal.throwIfAborted();
      p.active = { ...receipt };
      p.checked.checked = false;
      // List recovery remains available even when the review read loses its response.
      await refreshList(p, true);
      signal.throwIfAborted();
      await readReview(p, receipt, signal);
    });
  }
  function open(p, row) {
    const selected = file(p);
    const switching = p.active
      ? p.active.id !== row.id
      : selected && !api.ownsReceipt(p.documentType, selected, row.id);
    if (switching && !globalThis.confirm('打开这份收件会替换表单中另一份原件及其输入。继续吗？'))
      return;
    void perform(p, 'open', async (signal) => {
      let receipt = row;
      if (row.status !== 'confirmed') receipt = await api.resume(row.id, signal);
      signal.throwIfAborted();
      await readReview(p, receipt, signal, switching);
    });
  }
  function cancel(p, row) {
    if (!globalThis.confirm('取消这份未保存的收件并清除它的原件和候选字段？')) return;
    void perform(p, 'cancel', async (signal) => {
      const ownsAttempt = api.ownsReceipt(p.documentType, p.attemptFile, row.id);
      const receipt = await api.cancel(row.id, signal);
      signal.throwIfAborted();
      if (receipt.status === 'filed') {
        if (p.active?.id === row.id || (!p.active && ownsAttempt)) {
          p.active = { ...receipt, unavailable: true };
          p.attemptFile = null;
        }
        status(p, '这份收件已保存，请在报告列表中查看。');
      } else {
        if (p.active?.id === row.id) p.form.reset('收件已取消。');
        else if (ownsAttempt) p.attemptFile = null;
        status(p, '收件已取消。');
      }
      await refreshList(p, true);
      signal.throwIfAborted();
      scheduleReview(p);
    });
  }

  for (const kind of ['asq', 'health']) {
    const asq = kind === 'asq';
    const prefix = asq ? 'asq' : 'healthExam';
    const id = asq ? 'asq' : 'health-exam';
    const byId = (key) => doc.getElementById(id + '-background-' + key);
    const p = (panels[kind] = {
      kind,
      prefix,
      documentType: asq ? 'asq3_report' : 'child_health_exam',
      form: forms[kind],
      fileKey: asq ? 'asqFormSourceFile' : 'healthExamSourceFile',
      source: elements[prefix + 'SourceFile'],
      fileLabel: elements[prefix + 'SelectedFile'],
      editor: asq ? elements.asqReportForm : elements.healthExamForm,
      analyze: asq ? elements.asqOcrButton : elements.healthExamAnalyzeButton,
      checked: elements[prefix + 'ReviewedAgainstSource'],
      save: elements[prefix + 'SaveButton'],
      reset: elements[prefix + 'ResetButton'],
      formStatus: elements[prefix + 'FormStatus'],
      reportList: elements[prefix + 'ReportList'],
      upload: byId('upload'),
      refresh: byId('refresh'),
      list: byId('list'),
      status: byId('status'),
      help: byId('help'),
      rows: [],
      active: null,
      edited: new Set(),
    });
    p.resetText = p.reset.textContent;
    p.upload.addEventListener('click', () => upload(p));
    p.refresh.addEventListener('click', async () => {
      if (p.refresh.disabled) return;
      const active = p.active;
      await refreshList(p);
      if (active && active === p.active && !p.op)
        await perform(p, 'open', (signal) => readReview(p, p.active, signal));
    });
    p.list.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-receipt-id]');
      const row = p.rows.find((row) => row.id === button?.dataset.receiptId);
      if (!row || button.disabled) return;
      if (button.dataset.receiptAction === 'open') open(p, row);
      else if (button.dataset.receiptAction === 'cancel') cancel(p, row);
    });
    p.editor.addEventListener('input', (event) => {
      if (event.target !== p.checked && event.target !== p.source) {
        clearPageHint(event.target);
        p.edited.add(event.target);
      }
    });
  }

  function reset() {
    for (const p of Object.values(panels)) {
      p.op?.abort();
      p.op = null;
      p.listRequest?.abort();
      p.listRequest = null;
      p.rows = [];
      p.loaded = false;
      p.view = 'library';
      p.listFailed = false;
      if (p.active || p.attemptFile) p.form.reset('当前核对表单已关闭。');
      else leave(p.kind);
      p.list.replaceChildren();
      status(p, '登录后可查看自己的待处理收件。');
    }
    api.reset();
  }
  doc.addEventListener('visibilitychange', () => {
    for (const p of Object.values(panels)) {
      if (doc.hidden) abortTimer(p);
      else if (!p.op) scheduleReview(p);
    }
  });
  globalThis.addEventListener('pagehide', reset);
  return {
    has: (kind) => Boolean(panels[kind].active || panels[kind].attemptFile || panels[kind].op),
    busy: (kind) => Boolean(panels[kind]?.op),
    save: (kind, fields) => {
      const p = panels[kind];
      const active = p.active;
      if (!active?.reviewVersion || active.unavailable || !p.checked.checked) {
        status(p, '请先完成上传并打开可核对的收件，再逐项核对原件后保存。');
        return;
      }
      return perform(p, 'save', async (signal) => {
        status(p, '正在保存核对后的草稿…');
        const result = await api.save(
          active.id,
          {
            documentType: p.documentType,
            fields,
            expectedReviewVersion: active.reviewVersion,
            reviewedAgainstSource: true,
          },
          signal,
        );
        signal.throwIfAborted();
        if (result.reportId !== active.reportId || result.documentType !== p.documentType)
          throw new Error('Unexpected saved report');
        await saved(p, result.reportId, signal);
      });
    },
    update,
    leave,
    reset,
    view(kind, view) {
      const p = panels[kind];
      if (!p) return;
      if (p.view !== view && view === 'import') p.loaded = false;
      p.view = view;
      abortTimer(p);
      if (view === 'import') {
        p.form.update();
        scheduleReview(p);
      }
    },
  };
};
