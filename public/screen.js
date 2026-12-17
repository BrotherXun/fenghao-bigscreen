const { createApp } = Vue;

const screenApp = createApp({
  data() {
    const params = new URLSearchParams(location.search);
    const fragment = new URLSearchParams((location.hash || "").replace(/^#/, ""));
    let savedAccess = null;
    try { savedAccess = JSON.parse(sessionStorage.getItem("fenghao-screen-access") || "null"); } catch (_) { /* 登录页仍可展示。 */ }
    const accessMode = fragment.has("token") || (!params.has("deviceId") && savedAccess?.mode === "token");
    const accessToken = (fragment.has("token") ? fragment.get("token") : (savedAccess?.token || "")).trim();
    if (!accessMode || savedAccess?.token !== accessToken) savedAccess = null;
    let deviceId = params.get("deviceId") || "";
    let deviceToken = params.get("deviceToken") || "";
    if (accessMode) {
      deviceId = ""; deviceToken = "";
      try {
        sessionStorage.setItem("fenghao-screen-access", JSON.stringify({ mode: "token", token: accessToken,
          requestId: savedAccess?.requestId || "", session: savedAccess?.session || null,
          ...(savedAccess?.learningMode ? { learningMode: savedAccess.learningMode } : {}) }));
        // 片段不会发送到服务器；保留它以便微信打开后仍可复制到另一台电脑。
      } catch (_) { /* 保留链接；开始前必须能够保存幂等记录。 */ }
    } else try {
      if (deviceId) deviceToken ||= localStorage.getItem("fenghao-screen-device-token:" + deviceId) || "";
      if (deviceId && deviceToken) {
        localStorage.setItem("fenghao-screen-device-id", deviceId);
        localStorage.setItem("fenghao-screen-device-token:" + deviceId, deviceToken);
      }
      localStorage.removeItem?.("fenghao-screen-device-token");
    } catch (_) { /* 禁用持久存储时仍可使用本次内存配置。 */ }
    if (params.has("deviceToken") && typeof history !== "undefined") {
      params.delete("deviceToken");
      history.replaceState(null, "", (location.pathname || "/screen.html") + (params.size ? "?" + params : "") + (location.hash || ""));
    }
    return {
      accessMode,
      accessToken,
      accessSession: savedAccess?.session || null,
      accessRequestId: savedAccess?.requestId || "",
      accessState: savedAccess?.session ? "restoring" : "ready",
      accessBusy: false,
      accessLinkError: "",
      accessMessage: "请确认后再点「开始使用」。本次会话内刷新不重复扣次。",
      deviceId,
      deviceToken,
      device: {},
      session: {},
      videos: [],
      currentIndex: 0,
      stage: "boot",
      busy: false,
      error: "",
      message: "",
      pollTimer: null,
      deviceTimer: null,
      commandBusy: false,
      sessionEpoch: 0,
      learningMode: savedAccess?.learningMode === "personal" ? "personal" : "dispatch",
      videoDispatch: null,
      dispatchError: "",
      dispatchBusy: false,
      dispatchEpoch: 0,
      dispatchRequest: null,
      dispatchCancel: null,
      dispatchSequence: 0,
      dispatchTimer: null,
      dispatchExpiryTimer: null,
      playbackStates: {},
      assistantOpen: true,
      assistantViewMode: "voice",
      assistantBusy: false,
      assistantRequestId: 0,
      assistantAbort: null,
      assistantInput: "",
      assistantConnection: "正在检查问答服务…",
      assistantConnectionMode: "checking",
      assistantSpeechConfigured: false,
      assistantSpeechEnabled: false,
      assistantSpeakReplies: true,
      assistantSpeechRate: 1.0,
      assistantVoice: null,
      assistantVoiceState: "idle",
      assistantVoiceStatus: "语音待命",
      assistantVoiceHint: "正在检查语音服务…",
      assistantVoiceListening: false,
      assistantVoiceStarting: false,
      assistantSpeakingThisTurn: false,
      assistantLiveAnswer: "",
      assistantLiveStatus: "",
      assistantSuggestions: [
        "高处作业前需要检查什么？",
        "临时用电如何进行日常巡检？",
        "防水施工有哪些常见风险？",
      ],
      assistantMessages: [],
      adminLoginOpen: false,
      adminLoginBusy: false,
      adminLoginError: "",
      adminLoginForm: {
        username: "",
        password: "",
      },
      adminSession: null,
      adminVideoOpen: false,
      adminVideosBusy: false,
      adminVideosLoaded: false,
      adminVideosError: "",
      adminVideos: [],
      adminVideoSearch: "",
      adminSelectedVideoId: "",
      adminVideoPlaybackError: "",
      adminVideoFullscreen: false,
      adminVideoFullscreenListener: null,
      adminDispatchTitle: "",
      adminDispatchHours: 24,
      adminDispatchBusy: false,
      adminDispatchRequest: null,
      adminDispatchSequence: 0,
      adminDispatchError: "",
      adminDispatchNotice: "",
    };
  },
  computed: {
    title() {
      if (this.stage === "dispatch") return "现场视频扫码学习";
      if (this.stage === "waiting") return "扫码开始个人学习";
      if (this.stage === "identified") return "工人身份已识别";
      if (this.stage === "playing") return "正在播放安全教育视频";
      if (this.stage === "completed") return "本次学习完成";
      return "大屏机初始化";
    },
    subtitle() {
      if (this.stage === "dispatch") return "使用丰浩工人端扫码，在自己的手机完整观看并留下学习记录。";
      if (this.stage === "waiting") return "请使用工人端扫描二维码，开始个人安全教育学习。";
      if (this.stage === "identified") return "请核对学习人员信息后确认签到。";
      if (this.stage === "playing") return "请按课程顺序完成学习，进度将自动同步。";
      if (this.stage === "completed") return "学习记录已同步，请在手机端继续完成后续答题。";
      return "正在连接学习服务并准备本次会话。";
    },
    sessionStatusLabel() {
      if (this.stage === "dispatch") return this.videoDispatch ? "现场视频分发中" : "等待视频分发";
      const labels = {
        waiting_scan: "等待扫码",
        worker_identified: "待确认签到",
        checked_in: "学习进行中",
        playing: "学习进行中",
        learning_completed: "本次完成",
        expired: "二维码已过期",
        error: "会话异常",
      };
      return labels[this.session.status] || "正在准备";
    },
    displayExpireAt() {
      if (this.session.status === "expired") return "请重新生成二维码";
      if (!this.session.expireAt) return "正在生成";
      const date = new Date(this.session.expireAt);
      if (Number.isNaN(date.getTime())) return "请重新生成二维码";
      return new Intl.DateTimeFormat("zh-CN", {
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(date);
    },
    overallProgress() {
      if (!this.videos.length) return 0;
      return Math.round(this.videos.reduce((total, video) => total + Number(video.progress || 0), 0) / this.videos.length);
    },
    workerInitial() {
      return (this.session.worker && this.session.worker.name ? this.session.worker.name.slice(0, 1) : "工");
    },
    currentVideo() {
      return this.videos[this.currentIndex] || null;
    },
    voicePresentationState() {
      if (this.assistantVoiceState === "playing") return "speaking";
      if (this.assistantVoiceState === "thinking" || this.assistantBusy) return "thinking";
      if (this.assistantVoiceStarting || this.assistantVoiceListening || this.assistantVoiceState === "listening" || this.assistantVoiceState === "recording") return "listening";
      return "ready";
    },
    voiceStateTitle() {
      if (this.assistantVoiceStarting) return "正在开启聆听";
      const labels = {
        ready: "语音模式已就绪",
        listening: "正在聆听",
        thinking: "正在分析问题",
        speaking: "正在语音播报",
      };
      return labels[this.voicePresentationState];
    },
    voiceTranscript() {
      if (this.assistantVoiceStarting) return "正在连接语音服务并请求麦克风权限。";
      const lastUserMessage = [...this.assistantMessages].reverse().find((item) => item.role === "user" && item.content);
      if (this.voicePresentationState === "ready") return "开始聆听后，识别内容会显示在这里。";
      if (this.voicePresentationState === "thinking") return lastUserMessage ? `“${lastUserMessage.content}”` : "正在等待语音问题。";
      if (this.voicePresentationState === "speaking") return window.FenghaoAssistantText.stripBoldMarkers(this.voiceLatestAnswer) || "正在播报关键安全动作。";
      if (this.assistantVoiceState === "recording" && this.assistantVoiceStatus) return this.assistantVoiceStatus;
      return lastUserMessage ? `“${lastUserMessage.content}”` : "请直接说出施工或工程安全问题。";
    },
    voiceLatestAnswer() {
      if (this.assistantLiveAnswer) return this.assistantLiveAnswer;
      const latest = [...this.assistantMessages].reverse().find((item) => item.role === "assistant" && item.content && !item.localOnly);
      return latest?.content || "";
    },
    voiceLiveStatus() {
      if (this.assistantLiveStatus) return this.assistantLiveStatus;
      return "正在接收现场安全建议…";
    },
    filteredAdminVideos() {
      const keyword = this.adminVideoSearch.trim().toLocaleLowerCase();
      const rows = Array.isArray(this.adminVideos) ? this.adminVideos : [];
      return rows.filter((video) => {
        if (String(video?.type || "").toUpperCase() !== "VIDEO") return false;
        if (!keyword) return true;
        const searchable = [video.title, video.theme, video.category, video.fileName]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase();
        return searchable.includes(keyword);
      });
    },
    adminSelectedVideo() {
      const videos = this.filteredAdminVideos;
      return videos.find((video) => video.resourceId === this.adminSelectedVideoId) || videos[0] || null;
    },
    adminSessionLabel() {
      if (!this.adminSession) return "";
      const name = this.adminSession.name || this.adminSession.username || "项目管理员";
      const scope = [this.adminSession.tenantName, this.adminSession.projectId]
        .filter(Boolean)
        .join(" / ");
      return scope ? `${name}，${scope}` : `${name}，项目管理员已登录`;
    },
  },
  watch: {
    voicePresentationState(state) {
      this.$nextTick(() => {
        const video = this.$refs.assistantSpeakingVideo;
        if (!video) return;
        if (state === "speaking") {
          video.currentTime = 0;
          const playback = video.play();
          if (playback && typeof playback.catch === "function") playback.catch(() => {});
          return;
        }
        video.pause();
        video.currentTime = 0;
      });
    },
  },
  async mounted() {
    this.bindAdminVideoFullscreenEvents();
    FenghaoApi.onAccessRejected = (error, token) => {
      if (token && token === this.deviceToken) this.handleAccessError(error);
    };
    if (this.accessMode || !this.deviceId || !this.deviceToken) {
      this.accessMode = true;
      window.addEventListener?.("hashchange", this.onAccessLinkChange);
      if (this.accessSession) await this.restoreAccessSession();
      return;
    }
    this.startDevicePolling();
    await Promise.all([this.init(), this.openAssistant()]);
  },
  beforeUnmount() {
    window.removeEventListener?.("hashchange", this.onAccessLinkChange);
    FenghaoApi.onAccessRejected = null;
    this.sessionEpoch += 1;
    this.stopPolling();
    this.stopDispatchPolling();
    this.adminDispatchRequest = null;
    if (this.deviceTimer) clearInterval(this.deviceTimer);
    this.stopAssistantVoice();
    this.cancelAssistantRequest();
    this.exitAdminVideoFullscreen();
    this.unbindAdminVideoFullscreenEvents();
    this.pauseAdminVideo();
  },
  methods: {
    // The fragment can change without a navigation if the user pastes the full
    // invitation into a tab that is already on the bare screen address.
    onAccessLinkChange() {
      if (!this.accessMode || this.accessSession || this.accessBusy) return false;
      const token = new URLSearchParams((location.hash || "").slice(1)).get("token")?.trim();
      if (token == null || token === this.accessToken) return false;
      // Recreate the preview and its request id together before another link can be started.
      location.reload();
      return true;
    },
    loadAccessLink() {
      if (!this.accessMode || this.accessToken || this.accessSession || this.accessBusy) return;
      const input = this.$refs.accessLink;
      const text = input.value.trim();
      input.value = "";
      this.accessLinkError = "";
      try {
        const url = new URL(text);
        const tokens = new URLSearchParams(url.hash.slice(1)).getAll("token");
        if (url.origin !== location.origin || url.username || url.password ||
            !["/screen.html", "/"].includes(url.pathname) || tokens.length !== 1 ||
            !tokens[0] || tokens[0].length > 256 || /\s/.test(tokens[0])) throw Error();
        // Only keep the fragment on our own page. Reuse the normal preview,
        // request-id and restoration logic. Only Start may create a session.
        history.replaceState(null, "", "/screen.html#" + new URLSearchParams({ token: tokens[0] }));
        location.reload();
      } catch (_) {
        this.accessLinkError = text
          ? "这不是本站完整的大屏授权链接。请复制管理员发来的整条链接，包括 #token= 后的内容。"
          : "请先粘贴管理员发来的大屏授权链接。";
        input.focus();
      }
    },
    saveAccessSession() {
      try {
        sessionStorage.setItem("fenghao-screen-access", JSON.stringify({ mode: "token", token: this.accessToken,
          requestId: this.accessRequestId, session: this.accessSession, learningMode: this.learningMode }));
      } catch (_) { throw new Error("浏览器无法保存会话，请允许此站点使用会话存储后再开始。"); }
    },
    canUseScreen() {
      if (!this.accessMode) return true;
      if (this.accessState !== "active") return false;
      if (Date.parse(this.accessSession?.expiresAt) <= Date.now()) {
        this.handleAccessError({ status: 410, code: "ERR_SCREEN_ACCESS_EXPIRED" });
        return false;
      }
      return Boolean(this.deviceId && this.deviceToken);
    },
    handleAccessError(error) {
      if (!this.accessMode) return false;
      // 学习二维码也会返回 410；只有访问授权自己的错误码才结束本次付费会话。
      const expired = error.code === "ERR_SCREEN_ACCESS_EXPIRED";
      const exhausted = error.code === "ERR_SCREEN_ACCESS_EXHAUSTED";
      const invalid = error.code === "ERR_SCREEN_ACCESS_INVALID" || [401, 403].includes(error.status);
      if (!expired && !exhausted && !invalid) return false;
      this.accessState = expired ? "expired" : exhausted ? "exhausted" : "invalid";
      this.accessMessage = expired ? "本次大屏会话已到期。点击重新开始可开启新会话并扣 1 次。"
        : exhausted ? "此链接的使用次数已用完，请联系管理员获取新链接。" : "此大屏链接或会话已失效，请联系管理员确认授权。";
      this.sessionEpoch += 1;
      this.stopPolling();
      this.stopDispatchPolling();
      this.adminDispatchRequest = null;
      this.adminDispatchBusy = false;
      if (this.deviceTimer) clearInterval(this.deviceTimer);
      this.deviceTimer = null;
      this.$refs.learningVideo?.pause();
      this.stopAssistantVoice();
      this.assistantVoice?.disconnect?.();
      this.assistantVoice = null;
      this.cancelAssistantRequest();
      this.closeAdminLogin();
      this.adminLoginOpen = false;
      this.adminLoginForm.password = "";
      this.closeAdminVideoCenter();
      this.adminSession = null;
      this.assistantSpeechEnabled = false;
      this.assistantSpeechConfigured = false;
      this.assistantConnection = this.accessMessage;
      this.assistantConnectionMode = "access";
      this.assistantVoiceHint = this.accessMessage;
      this.deviceId = ""; this.deviceToken = ""; this.device = {};
      this.session = {}; this.videos = []; this.playbackStates = {};
      this.busy = false;
      this.accessSession = null; this.accessRequestId = "";
      try { this.saveAccessSession(); } catch (_) { /* 失效凭据不会再用于本页面请求。 */ }
      return true;
    },
    async acceptAccessSession(data) {
      if (!data?.accessSessionId || !data.deviceId || !data.deviceToken || !Number.isFinite(Date.parse(data.expiresAt))) {
        throw new Error("会话响应不完整，请点击重试以恢复本次开启结果。");
      }
      this.accessSession = data;
      this.saveAccessSession();
      this.deviceId = data.deviceId; this.deviceToken = data.deviceToken;
      this.accessState = "active";
      this.accessMessage = `剩余 ${data.remainingUses} 次（共 ${data.maxUses} 次）；本次会话内刷新不扣次。`;
      if (!this.canUseScreen()) return;
      this.startDevicePolling();
      await Promise.all([this.init(), this.openAssistant()]);
    },
    async restoreAccessSession() {
      if (this.accessBusy || !this.accessSession) return;
      this.accessBusy = true;
      this.accessState = "restoring";
      this.accessMessage = "正在恢复本次会话，不会扣除使用次数…";
      try {
        const data = await FenghaoApi.screenAccessSession(this.accessSession.accessSessionId, this.accessSession.deviceToken);
        await this.acceptAccessSession(data);
      } catch (error) {
        if (!this.handleAccessError(error)) {
          this.accessState = "error";
          this.accessMessage = "暂时无法恢复本次会话，请重试恢复；不会自动开启新会话。";
        }
      } finally { this.accessBusy = false; }
    },
    async startAccessSession() {
      if (this.accessBusy || this.accessState === "active" || this.accessState === "exhausted") return;
      if (this.accessSession) return this.restoreAccessSession();
      if (this.onAccessLinkChange()) return;
      if (!this.accessToken) {
        this.accessMessage = "请使用管理员提供的大屏授权链接打开页面。";
        return;
      }
      this.accessBusy = true;
      try {
        if (!this.accessRequestId) {
          const bytes = crypto.getRandomValues(new Uint8Array(16));
          this.accessRequestId = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
        }
        // 先保存请求标识。结果未知时刷新或重试都沿用同一标识，不能再次扣次。
        this.saveAccessSession();
        const data = await FenghaoApi.createScreenAccessSession(this.accessToken, this.accessRequestId);
        await this.acceptAccessSession(data);
      } catch (error) {
        if (!this.handleAccessError(error)) {
          this.accessState = "error";
          this.accessMessage = error.message || "本次开启结果暂无法确认，请点击重试恢复同一次请求。";
        }
      } finally { this.accessBusy = false; }
    },
    deviceHeaders() {
      return { "X-Screen-Device-ID": this.deviceId, "X-Screen-Device-Token": this.deviceToken };
    },
    clearDispatchQr() {
      const node = this.$refs.dispatchQr;
      if (node) { node.replaceChildren(); node.removeAttribute("title"); }
    },
    validDispatchRow(row) {
      if (!row || row.status !== "ACTIVE" || row.deviceId !== this.deviceId || Date.parse(row.expiresAt) <= Date.now()
        || !Number.isFinite(Date.parse(row.expiresAt))) return false;
      const match = String(row.qrCode || "").match(/^screen-video:([^:]{1,128}):([A-Za-z0-9_-]{16,256})$/);
      return Boolean(match && match[1] === row.dispatchId);
    },
    renderDispatchQr() {
      this.clearDispatchQr();
      if (!this.validDispatchRow(this.videoDispatch) || !this.$refs.dispatchQr) return;
      if (typeof window.QRCode !== "function") { this.dispatchError = "二维码组件未加载，请刷新页面重试。"; return; }
      try {
        new window.QRCode(this.$refs.dispatchQr, { text: this.videoDispatch.qrCode, width: 240, height: 240,
          correctLevel: window.QRCode.CorrectLevel.M });
        this.$refs.dispatchQr.removeAttribute("title");
      } catch (_) { this.dispatchError = "二维码生成失败，请刷新分发重试。"; this.clearDispatchQr(); }
    },
    stopDispatchPolling() {
      this.dispatchEpoch++;
      const cancel = this.dispatchCancel;
      this.dispatchCancel = null;
      cancel?.();
      if (this.dispatchTimer) clearInterval(this.dispatchTimer);
      if (this.dispatchExpiryTimer) clearInterval(this.dispatchExpiryTimer);
      this.dispatchTimer = null; this.dispatchExpiryTimer = null; this.dispatchRequest = null;
      this.dispatchBusy = false; this.videoDispatch = null;
      this.clearDispatchQr();
    },
    isDispatchVisible() {
      return this.stage === "dispatch" && !this.assistantOpen && !this.adminVideoOpen && !this.adminLoginOpen;
    },
    resumeDispatchIfVisible() {
      if (!this.isDispatchVisible() || this.dispatchTimer || this.dispatchRequest
        || !this.deviceId || !this.deviceToken || !this.canUseScreen()) return;
      return this.startDispatchPolling();
    },
    async startDispatchPolling() {
      this.stopDispatchPolling();
      if (!this.isDispatchVisible()) return;
      this.dispatchTimer = setInterval(this.pollVideoDispatch, 5000);
      this.dispatchExpiryTimer = setInterval(() => {
        if (this.videoDispatch && (!this.canUseScreen() || !this.validDispatchRow(this.videoDispatch))) {
          this.videoDispatch = null; this.clearDispatchQr();
        }
      }, 1000);
      await this.pollVideoDispatch();
    },
    async pollVideoDispatch() {
      if (!this.canUseScreen() || !this.deviceId || !this.deviceToken || !this.isDispatchVisible() || this.dispatchRequest) return;
      const context = { requestId: ++this.dispatchSequence, epoch: this.dispatchEpoch, deviceId: this.deviceId, token: this.deviceToken };
      const current = () => context.epoch === this.dispatchEpoch && context.deviceId === this.deviceId
        && context.token === this.deviceToken && this.isDispatchVisible() && this.canUseScreen();
      this.dispatchRequest = context.requestId; this.dispatchBusy = true;
      const controller = new AbortController();
      let rejectRead;
      const interrupted = new Promise((_resolve, reject) => { rejectRead = reject; });
      const timeout = setTimeout(() => {
        if (this.dispatchRequest !== context.requestId) return;
        rejectRead(new Error("现场视频读取超时，请点击刷新重试。"));
        controller.abort();
      }, 15000);
      const cancel = () => {
        clearTimeout(timeout);
        rejectRead(new Error("已停止读取当前分发。"));
        controller.abort();
      };
      this.dispatchCancel = cancel;
      try {
        const row = await Promise.race([
          FenghaoApi.screenVideoDispatch(context.deviceId, context.token, { signal: controller.signal }), interrupted,
        ]);
        if (!current()) return;
        const previous = this.videoDispatch?.qrCode;
        this.videoDispatch = this.validDispatchRow(row) ? row : null;
        this.dispatchError = row && row.status === "ACTIVE" && !this.videoDispatch ? "当前分发已失效，请联系管理员重新发布。" : "";
        if (previous !== this.videoDispatch?.qrCode) this.$nextTick(() => { if (current()) this.renderDispatchQr(); });
      } catch (error) {
        if (!current()) return;
        this.videoDispatch = null; this.clearDispatchQr();
        this.dispatchError = error.message || "临时视频暂时无法读取，请重试。";
      } finally {
        clearTimeout(timeout);
        if (this.dispatchRequest === context.requestId) {
          this.dispatchRequest = null; this.dispatchBusy = false;
          if (this.dispatchCancel === cancel) this.dispatchCancel = null;
        }
      }
    },
    async openDispatchLearning() {
      if (!this.canUseScreen() || !this.deviceId || !this.deviceToken) {
        this.error = "请先点击开始使用，开启本次设备会话。"; return;
      }
      this.closeAdminVideoCenter({ resumeDispatch: false }); this.closeAssistant({ resumeDispatch: false });
      this.$refs.learningVideo?.pause(); this.sessionEpoch++; this.stopPolling();
      // Requests for the old personal session no longer own this flag.
      this.busy = false;
      this.learningMode = "dispatch"; this.stage = "dispatch"; this.error = ""; this.dispatchError = "";
      if (this.accessMode) { try { this.saveAccessSession(); } catch (_) { /* 本次仍可读取分发。 */ } }
      await this.startDispatchPolling();
    },
    async openPersonalLearning() {
      if (!this.canUseScreen()) return;
      this.stopDispatchPolling(); this.closeAssistant({ resumeDispatch: false }); this.closeAdminVideoCenter({ resumeDispatch: false });
      this.learningMode = "personal";
      if (this.accessMode) { try { this.saveAccessSession(); } catch (_) { /* 不影响当前学习。 */ } }
      await this.init();
    },
    formatDispatchExpiry(value) {
      const date = new Date(value);
      return Number.isFinite(date.getTime()) ? date.toLocaleString("zh-CN", { hour12: false }) : "-";
    },
    formatDispatchDuration(value) {
      const seconds = Math.ceil(Number(value || 0) / 1000);
      return `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
    },
    isAdminVideoDispatchable(video) {
      return this.isAdminVideoPlayable(video) && video.status === "ACTIVE" && video.processingStatus === "READY" && Number(video.durationMs) > 0;
    },
    startDevicePolling() {
      if (this.deviceTimer) clearInterval(this.deviceTimer);
      this.deviceTimer = setInterval(this.pollDeviceCommands, 5000);
    },
    applyPlayback() {
      const video = this.$refs.learningVideo;
      if (!video) return;
      const config = this.device.playback || {};
      const volume = Number(config.volume);
      if (config.volume != null && Number.isFinite(volume)) video.volume = Math.max(0, Math.min(1, volume / 100));
      video.autoplay = config.autoPlay !== false;
    },
    async pollDeviceCommands() {
      if (!this.canUseScreen()) return;
      if (this.commandBusy || !this.deviceId || !this.deviceToken) return;
      const deviceToken = this.deviceToken;
      this.commandBusy = true;
      try {
        const device = await FenghaoApi.screenConfig(this.deviceId, deviceToken);
        if (deviceToken !== this.deviceToken || !this.canUseScreen()) return;
        this.device = device;
        this.applyPlayback();
        if (this.stage !== "dispatch" && !this.busy && this.session.sessionId && Object.prototype.hasOwnProperty.call(this.device, "currentSessionId")
          && this.device.currentSessionId === null) {
          this.$refs.learningVideo?.pause();
          await this.createSession();
        }
        const commands = await FenghaoApi.screenDeviceCommands(this.deviceId, this.deviceToken);
        if (deviceToken !== this.deviceToken || !this.canUseScreen()) return;
        for (const command of commands) {
          let result = { status: "FAILED", detail: "浏览器终端不支持操作系统重启" };
          if (command.action === "RECONNECT") {
            try {
              if (this.busy) throw new Error("当前学习请求尚未结束，请稍后重连。");
              this.sessionEpoch += 1;
              const sessionId = this.stage === "dispatch" ? null : this.device.currentSessionId || this.session.sessionId;
              if (this.stage === "dispatch") {
                await this.pollVideoDispatch();
              } else
              if (sessionId) {
                const data = await FenghaoApi.screenSession(sessionId, this.deviceToken);
                if (deviceToken !== this.deviceToken || !this.canUseScreen()) return;
                if (data?.sessionId !== sessionId) throw new Error("会话响应不匹配。");
                this.session = data;
                this.videos = data.videos || [];
                this.currentIndex = 0;
                this.stage = data.status === "worker_identified" ? "identified"
                  : ["checked_in", "playing", "learning_completed"].includes(data.status) ? "playing" : "waiting";
                if (data.status === "learning_completed") await this.finishAll();
                this.startPolling();
              } else await this.createSession();
              result = { status: "SUCCESS", detail: "设备配置和当前会话已重新同步" };
            } catch (error) { result = { status: "FAILED", detail: error.message || "设备重连失败" }; }
          } else if (command.action !== "RESTART") result.detail = "浏览器终端不支持此设备指令";
          if (deviceToken !== this.deviceToken || !this.canUseScreen()) return;
          await FenghaoApi.ackScreenDeviceCommand(this.deviceId, command.id, this.deviceToken, result);
        }
      } catch (error) {
        if (deviceToken !== this.deviceToken) return;
        this.error = error.message || "设备同步失败，请检查网络或设备配置。";
        if ([401, 403].includes(error.status)) {
          this.$refs.learningVideo?.pause();
          this.stopAssistantVoice();
        }
      } finally { this.commandBusy = false; }
    },
    learningContext() {
      return { epoch: this.sessionEpoch, sessionId: this.session.sessionId, assignmentId: this.session.assignmentId, deviceToken: this.deviceToken };
    },
    isCurrentLearningContext(context) {
      return context.epoch === this.sessionEpoch && context.sessionId === this.session.sessionId
        && context.assignmentId === this.session.assignmentId
        && context.deviceToken === this.deviceToken;
    },
    async init() {
      if (!this.canUseScreen()) return;
      const deviceToken = this.deviceToken;
      const epoch = this.sessionEpoch;
      const current = () => epoch === this.sessionEpoch && deviceToken === this.deviceToken && this.canUseScreen();
      this.stage = "boot";
      this.error = "";
      try {
        if (!this.deviceId || !this.deviceToken) throw new Error("请由管理员配置设备编号与设备令牌后启动大屏。");
        const device = await FenghaoApi.screenConfig(this.deviceId, deviceToken);
        if (!current()) return;
        this.device = device;
        if (this.learningMode !== "personal") {
          this.stage = "dispatch";
          if (!this.assistantOpen) await this.startDispatchPolling();
          return;
        }
        if (this.device.currentSessionId) {
          this.session = { sessionId: this.device.currentSessionId };
          this.stage = "waiting";
          await this.pollSession();
          if (!current()) return;
          this.startPolling();
        } else await this.createSession();
      } catch (error) {
        if (current()) this.error = error.message || "大屏机初始化失败";
      }
    },
    async createSession() {
      if (!this.canUseScreen()) return;
      const epoch = ++this.sessionEpoch;
      this.playbackStates = {};
      this.stopPolling();
      this.busy = true;
      try {
        const data = await FenghaoApi.createScreenSession(this.deviceId, this.deviceToken);
        if (epoch !== this.sessionEpoch) return;
        this.session = data;
        this.videos = [];
        this.currentIndex = 0;
        this.stage = "waiting";
        this.error = "";
        this.message = "请使用手机扫描二维码。";
        this.startPolling();
      } catch (error) {
        if (epoch === this.sessionEpoch) {
          this.error = error.message || "创建学习会话失败，请重试。";
          throw error;
        }
      } finally {
        if (epoch === this.sessionEpoch) this.busy = false;
      }
    },
    startPolling() {
      this.stopPolling();
      if (this.session.status === "expired") return;
      this.pollTimer = setInterval(this.pollSession, 2000);
      this.pollSession();
    },
    stopPolling() {
      if (this.pollTimer) clearInterval(this.pollTimer);
      this.pollTimer = null;
    },
    async pollSession() {
      if (!this.session.sessionId || this.session.status === "expired" || this.busy || this.stage === "playing" || this.stage === "completed") return;
      const context = this.learningContext();
      const stage = this.stage;
      try {
        const data = await FenghaoApi.screenSession(context.sessionId, context.deviceToken);
        if (!this.isCurrentLearningContext(context) || this.session.status === "expired" || this.busy || this.stage !== stage) return;
        if (data?.sessionId !== context.sessionId) throw new Error("会话响应不匹配，请重试。");
        this.session = Object.assign({}, this.session, data);
        if (data.status === "worker_identified") {
          this.stage = "identified";
          this.message = "工人已扫码，请确认开始学习。";
        } else if (data.status === "checked_in" || data.status === "playing") {
          this.videos = data.videos || [];
          this.stage = "playing";
        } else if (data.status === "learning_completed") {
          this.videos = data.videos || [];
          this.stage = "playing";
          await this.finishAll(context);
        } else if (data.status === "expired") {
          this.error = "二维码已过期，请重新生成。";
          this.stopPolling();
        } else if (data.status === "error") {
          this.error = data.errorMessage || "识别失败";
        }
      } catch (error) {
        if (this.isCurrentLearningContext(context) && this.session.status !== "expired" && this.stage === stage) {
          if (error.code === "ERR_QR_EXPIRED") {
            this.session = Object.assign({}, this.session, { status: "expired" });
            this.error = "二维码已过期，请重新生成。";
            this.stopPolling();
          } else this.error = error.message || "会话轮询失败";
        }
      }
    },
    async startLearning() {
      if (!this.session.sessionId || this.busy) return;
      const context = this.learningContext();
      this.busy = true;
      this.error = "";
      try {
        const data = await FenghaoApi.screenCheckin(context.sessionId, context.deviceToken);
        if (!this.isCurrentLearningContext(context)) return;
        if (data?.sessionId !== context.sessionId) throw new Error("签到响应不匹配，请重试。");
        this.session = Object.assign({}, this.session, data, { status: data.status });
        this.videos = data.videos || [];
        this.stage = "playing";
        this.message = "已签到，开始播放个人学习内容。";
      } catch (error) {
        if (this.isCurrentLearningContext(context)) this.error = error.message || "开始学习失败";
      } finally {
        if (this.isCurrentLearningContext(context)) this.busy = false;
      }
    },
    learningPlaybackState(player = this.$refs.learningVideo) {
      const videoId = player?.dataset?.videoId || this.currentVideo?.videoId;
      const video = this.videos.find((item) => item.videoId === videoId);
      if (!player || !this.safeAdminVideoUrl(video?.videoUrl)) throw new Error("当前课程没有可播放的视频，无法完成学习。");
      if (!video.unitId || !this.session.assignmentId || !this.session.sessionId) throw new Error("当前课程缺少新版培训单元信息，请在管理后台检查培训发布。");
      const context = this.learningContext();
      const key = `${context.epoch}:${context.sessionId}:${video.unitId}`;
      if (!this.playbackStates[key]) this.playbackStates[key] = {
        context, videoId, unitId: video.unitId, player, queue: Promise.resolve(), row: null,
        initializing: null, sequence: 0, position: 0, pending: null, playing: false,
        preparing: false, failed: false, completed: false, seeking: false, restoringPosition: false,
        lastHeartbeatAt: 0, lastObservedPosition: 0,
      };
      return this.playbackStates[key];
    },
    async ensureLearningPlayback(state) {
      if (state.row) return state.row;
      if (state.initializing) return state.initializing;
      state.initializing = (async () => {
        const row = await FenghaoApi.startScreenPlayback(state.context.sessionId, state.unitId, state.context.deviceToken);
        if (!this.isCurrentLearningContext(state.context)) return null;
        if (!row?.playbackSessionId || row.assignmentId !== state.context.assignmentId
          || row.unitId !== state.unitId || row.resourceId !== state.videoId) throw new Error("播放会话与当前培训视频不匹配。");
        state.row = row;
        state.sequence = Number(row.lastSequence) || 0;
        state.position = Number(row.acceptedPositionMs) || 0;
        return row;
      })();
      try { return await state.initializing; } finally { state.initializing = null; }
    },
    async postLearningPlayback(state) {
      const event = state.pending;
      const data = await FenghaoApi.screenPlaybackEvent(state.context.sessionId, state.unitId, state.context.deviceToken, event);
      if (!this.isCurrentLearningContext(state.context)) return null;
      state.sequence = event.sequence;
      state.position = Number(data.acceptedPositionMs) || 0;
      state.pending = null;
      state.failed = false;
      this.error = "";
      const index = this.videos.findIndex((item) => item.videoId === state.videoId && item.unitId === state.unitId);
      if (index < 0) return null;
      state.completed = data.completionStatus === "COMPLETED";
      this.videos[index] = { ...this.videos[index], progress: state.completed ? 100 : Number(data.coveragePercent) || 0, status: state.completed ? "finished" : "playing" };
      this.session.gate = { ...(this.session.gate || {}), status: data.gateStatus, blockedReasonCode: data.blockedReasonCode };
      if (event.type === "ENDED") {
        state.playing = false;
        if (!state.completed) this.error = "服务端尚未确认完整播放，请从未完成的位置继续学习后重试。";
        else if (data.gateStatus === "EXAM_READY" || this.videos.filter((item) => item.mustComplete !== false).every((item) => item.status === "finished")) await this.finishAll(state.context);
        else if (this.currentVideo?.videoId === state.videoId) this.nextVideo();
      }
      return data;
    },
    playbackEventId() {
      if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    },
    queueLearningPlayback(state, type, position, rate = 1) {
      state.queue = state.queue.catch(() => null).then(async () => {
        if (!this.isCurrentLearningContext(state.context)) return null;
        try {
          if (!await this.ensureLearningPlayback(state)) return null;
          if (!state.pending) {
            const to = Math.max(0, Math.min(Number(state.row.durationMs), Math.round(position)));
            state.pending = {
              eventId: this.playbackEventId(), playbackSessionId: state.row.playbackSessionId,
              sequence: state.sequence + 1, type, fromPositionMs: type === "START" ? to : state.position,
              toPositionMs: to, playbackRate: Number(rate) || 1, occurredAt: new Date().toISOString(),
            };
          }
          return await this.postLearningPlayback(state);
        } catch (error) {
          if (this.isCurrentLearningContext(state.context)) {
            // This explicit rejection occurs before persistence; uncertain failures keep pending.
            if (state.pending?.type === "HEARTBEAT" && error.status === 409
              && error.code === "ERR_PLAYBACK_EVENT_INVALID"
              && error.message === "请先发送 START 开始或恢复播放") {
              state.pending = null;
              state.playing = false;
            }
            state.failed = true;
            this.error = error.message || "播放记录保存失败，请重试当前记录。";
            state.player.pause();
          }
          return null;
        }
      });
      return state.queue;
    },
    async onLearningPlay(event) {
      const player = event?.currentTarget || this.$refs.learningVideo;
      let state;
      try {
        state = this.learningPlaybackState(player);
        if (state.playing || state.preparing || state.completed) return;
        state.preparing = true;
        player.pause();
        if (!state.row) {
          const row = await this.ensureLearningPlayback(state);
          if (!row || !this.isCurrentLearningContext(state.context)) return;
          if (Math.abs(player.currentTime * 1000 - state.position) > 1) {
            state.restoringPosition = true;
            player.currentTime = state.position / 1000;
          }
        }
        if (state.pending && state.pending.type !== "START") {
          if (!await this.queueLearningPlayback(state, "START", player.currentTime * 1000, player.playbackRate)
            || state.completed || !this.isCurrentLearningContext(state.context)) return;
        }
        const accepted = await this.queueLearningPlayback(state, "START", player.currentTime * 1000, player.playbackRate);
        if (!accepted || !this.isCurrentLearningContext(state.context)) return;
        state.playing = true;
        state.lastHeartbeatAt = Date.now();
        state.lastObservedPosition = player.currentTime * 1000;
        if (state.preparing) await player.play();
      } catch (error) {
        if (!state || this.isCurrentLearningContext(state.context)) this.error = error.message || "视频播放初始化失败，请重试。";
        player?.pause();
      } finally { if (state) state.preparing = false; }
    },
    onLearningMetadata() { this.applyPlayback(); },
    async onLearningPause(event) {
      try {
        const state = this.learningPlaybackState(event?.currentTarget);
        if (!state.row || !state.player.paused || state.player.ended || state.preparing || state.failed || state.completed || state.seeking || state.restoringPosition) return;
        state.playing = false;
        return await this.queueLearningPlayback(state, "PAUSE", state.player.currentTime * 1000, state.player.playbackRate);
      } catch (error) { this.error = error.message; }
    },
    async onLearningTimeUpdate(event) {
      try {
        const state = this.learningPlaybackState(event?.currentTarget);
        if (!state.playing || state.seeking || state.failed || state.completed || state.player.paused) return;
        state.lastObservedPosition = state.player.currentTime * 1000;
        if (Date.now() - state.lastHeartbeatAt < 5000) return;
        state.lastHeartbeatAt = Date.now();
        return await this.queueLearningPlayback(state, "HEARTBEAT", state.lastObservedPosition, state.player.playbackRate);
      } catch (error) { this.error = error.message; }
    },
    async onLearningSeeking(event) {
      try {
        const state = this.learningPlaybackState(event?.currentTarget);
        if (state.restoringPosition) return;
        state.seeking = true;
        if (state.row && !state.failed && !state.completed) await this.queueLearningPlayback(state, "PAUSE", state.lastObservedPosition, state.player.playbackRate);
      } catch (error) { this.error = error.message; }
    },
    async onLearningSeeked(event) {
      try {
        const state = this.learningPlaybackState(event?.currentTarget);
        if (state.restoringPosition) { state.restoringPosition = false; return; }
        state.seeking = false;
        state.lastObservedPosition = state.player.currentTime * 1000;
        state.playing = false;
        if (state.row && !state.completed && !state.player.paused) return await this.onLearningPlay({ currentTarget: state.player });
      } catch (error) { this.error = error.message; }
    },
    async onLearningEnded(event) {
      try {
        const state = this.learningPlaybackState(event?.currentTarget);
        if (!state.player.ended || !state.row) throw new Error("请实际完整播放视频后再检查完成结果。");
        if (state.completed) return this.finishCurrentVideo();
        return await this.queueLearningPlayback(state, "ENDED", state.player.currentTime * 1000, state.player.playbackRate);
      } catch (error) { this.error = error.message; }
    },
    async reportProgress() {
      try {
        const state = this.learningPlaybackState();
        if (!state.row) throw new Error("请先实际播放视频，再保存播放记录。");
        return await this.queueLearningPlayback(state, "HEARTBEAT", state.player.currentTime * 1000, state.player.playbackRate);
      } catch (error) { this.error = error.message; return null; }
    },
    async finishCurrentVideo() {
      try {
        const state = this.learningPlaybackState();
        if (state.completed) {
          if (this.videos.filter((item) => item.mustComplete !== false).every((item) => item.status === "finished")) return await this.finishAll(state.context);
          return this.nextVideo();
        }
        if (state.player.ended && state.row) return await this.onLearningEnded({ currentTarget: state.player });
        if (state.row) await this.reportProgress();
        this.error = "请实际完整播放视频后再检查完成结果。";
      } catch (error) { this.error = error.message; }
    },
    selectLearningVideo(index) {
      if (index === this.currentIndex) return;
      this.$refs.learningVideo?.pause();
      this.currentIndex = index;
    },
    nextVideo() {
      if (this.currentIndex < this.videos.length - 1) {
        this.selectLearningVideo(this.currentIndex + 1);
      }
    },
    async finishAll(context = this.learningContext()) {
      if (!context.sessionId || !this.isCurrentLearningContext(context)) return false;
      const wasBusy = this.busy;
      this.busy = true;
      this.error = "";
      try {
        const data = await FenghaoApi.screenComplete(context.sessionId, context.deviceToken);
        if (!this.isCurrentLearningContext(context)) return false;
        if (data?.sessionId !== context.sessionId) throw new Error("学习完成响应不匹配，请重试。");
        if (data.status !== "learning_completed" || data.allCompleted !== true) {
          throw new Error("服务端尚未确认全部视频完成，请重试。");
        }
        if (data.examUnlocked !== true || (context.assignmentId
          && (data.assignmentId !== context.assignmentId || data.gate?.status !== "EXAM_READY"))) {
          throw new Error("视频学习已完成，但手机端答题尚未解锁，请确认其他必学内容后重试。");
        }
        this.session = Object.assign({}, this.session, data);
        this.stage = "completed";
        this.message = "学习完成，手机端答题入口已解锁。";
        this.stopPolling();
        return true;
      } catch (error) {
        if (this.isCurrentLearningContext(context)) this.error = error.message || "学习完成确认失败，请重试。";
        return false;
      } finally {
        if (this.isCurrentLearningContext(context)) this.busy = wasBusy;
      }
    },
    async clearAndRestart() {
      if (!this.canUseScreen()) return;
      if (!this.session.sessionId) return this.createSession();
      this.sessionEpoch += 1;
      this.$refs.learningVideo?.pause();
      this.playbackStates = {};
      const context = this.learningContext();
      this.stopPolling();
      this.busy = true;
      this.error = "";
      try {
        await FenghaoApi.screenClear(context.sessionId, context.deviceToken);
        if (!this.isCurrentLearningContext(context)) return;
        await this.createSession();
      } catch (error) {
        // createSession 会更新 epoch；只在仍属于本次操作时显示错误。
        if (this.isCurrentLearningContext(context)) this.error = error.message || "清空会话失败";
      } finally {
        if (this.isCurrentLearningContext(context)) {
          this.busy = false;
        }
      }
    },
    async resetSession() {
      await this.clearAndRestart();
    },
    getScreenAdminApiBase() {
      const value = String(window.FenghaoApi?.apiBase || "").trim();
      if (!value) return "";
      try {
        const parsed = new URL(value);
        return ["http:", "https:"].includes(parsed.protocol) ? value.replace(/\/+$/, "") : "";
      } catch (_) {
        return "";
      }
    },
    screenAdminApiUrl(path) {
      const base = this.getScreenAdminApiBase();
      return base ? `${base}${path}` : path;
    },
    async requestScreenAdminApi(path, options) {
      const config = Object.assign({ method: "GET", requiresAuth: true }, options || {});
      const requiresAuth = config.requiresAuth;
      delete config.requiresAuth;
      const headers = Object.assign({ Accept: "application/json" }, config.headers || {});
      if (requiresAuth && this.adminSession?.token) {
        headers.Authorization = `Bearer ${this.adminSession.token}`;
      }
      if (config.body && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      const response = await fetch(this.screenAdminApiUrl(path), Object.assign({}, config, { headers }));
      const contentType = response.headers.get("content-type") || "";
      const payload = contentType.includes("application/json")
        ? await response.json().catch(() => null)
        : null;
      if (!response.ok || (payload && payload.success === false)) {
        const error = new Error(payload?.message || `请求失败，请稍后重试。`);
        error.status = response.status;
        throw error;
      }
      return payload && Object.prototype.hasOwnProperty.call(payload, "success") ? payload.data : payload;
    },
    isProjectAdminRole(role) {
      return ["PROJECT_ADMIN", "TENANT_ADMIN", "ADMIN", "SAFETY"].includes(String(role || "").trim().toUpperCase());
    },
    openAdminLogin() {
      if (this.adminSession) {
        this.openAdminVideoCenter();
        return;
      }
      this.closeAssistant({ resumeDispatch: false });
      this.adminLoginError = "";
      this.adminLoginOpen = true;
      this.$nextTick(() => this.$refs.adminLoginUsername?.focus());
    },
    closeAdminLogin(options) {
      if (this.adminLoginBusy) return;
      this.adminLoginOpen = false;
      this.adminLoginError = "";
      this.adminLoginForm.password = "";
      if (options?.resumeDispatch !== false) return this.resumeDispatchIfVisible();
    },
    async submitAdminLogin() {
      if (!this.canUseScreen()) return;
      const accessSessionId = this.accessSession?.accessSessionId;
      const username = this.adminLoginForm.username.trim();
      const password = this.adminLoginForm.password;
      if (!username || !password || this.adminLoginBusy) return;
      this.adminLoginBusy = true;
      this.adminLoginError = "";
      try {
        const data = await this.requestScreenAdminApi("/api/v1/admin/auth/login", {
          method: "POST",
          requiresAuth: false,
          body: JSON.stringify({ username, password }),
        });
        if (accessSessionId !== this.accessSession?.accessSessionId || !this.canUseScreen()) return;
        if (!data?.token || !this.isProjectAdminRole(data.role)) {
          throw new Error("该账号不是项目管理员，不能使用大屏视频查看。");
        }
        if (data.passwordChangeRequired === true) {
          this.adminLoginForm.password = "";
          throw new Error("请先在现有管理后台修改初始密码，再返回此处登录。");
        }
        this.adminSession = {
          token: data.token,
          username: data.username || username,
          name: data.name || data.username || username,
          role: data.role,
          tenantName: data.tenantName || "",
          projectId: data.projectId || "",
        };
        this.adminLoginForm.password = "";
        this.adminLoginOpen = false;
        this.adminVideoOpen = true;
        this.adminVideoSearch = "";
        this.$nextTick(() => this.$refs.adminVideoOverlay?.focus());
        await this.loadAdminVideos();
      } catch (error) {
        this.adminLoginError = error?.message || "登录失败，请检查账号和密码。";
      } finally {
        this.adminLoginBusy = false;
      }
    },
    openAdminVideoCenter() {
      if (!this.canUseScreen()) return;
      this.stopDispatchPolling();
      if (!this.adminSession) {
        this.openAdminLogin();
        return;
      }
      this.closeAssistant({ resumeDispatch: false });
      this.adminVideoOpen = true;
      this.$nextTick(() => this.$refs.adminVideoOverlay?.focus());
      if (!this.adminVideosLoaded) this.loadAdminVideos();
    },
    closeAdminVideoCenter(options) {
      this.exitAdminVideoFullscreen();
      this.pauseAdminVideo();
      this.adminVideoOpen = false;
      this.adminVideoPlaybackError = "";
      if (options?.resumeDispatch !== false) return this.resumeDispatchIfVisible();
    },
    bindAdminVideoFullscreenEvents() {
      if (typeof document === "undefined" || this.adminVideoFullscreenListener) return;
      this.adminVideoFullscreenListener = () => this.handleAdminVideoFullscreenChange();
      document.addEventListener("fullscreenchange", this.adminVideoFullscreenListener);
      document.addEventListener("webkitfullscreenchange", this.adminVideoFullscreenListener);
    },
    unbindAdminVideoFullscreenEvents() {
      if (typeof document === "undefined" || !this.adminVideoFullscreenListener) return;
      document.removeEventListener("fullscreenchange", this.adminVideoFullscreenListener);
      document.removeEventListener("webkitfullscreenchange", this.adminVideoFullscreenListener);
      this.adminVideoFullscreenListener = null;
    },
    getAdminVideoFullscreenElement() {
      if (typeof document === "undefined") return null;
      return document.fullscreenElement || document.webkitFullscreenElement || null;
    },
    isAdminVideoInFullscreen() {
      const fullscreenElement = this.getAdminVideoFullscreenElement();
      const frame = this.$refs.adminVideoFrame;
      const player = this.$refs.adminVideoPlayer;
      return Boolean(fullscreenElement && (
        fullscreenElement === frame
        || fullscreenElement === player
        || (frame && typeof frame.contains === "function" && frame.contains(fullscreenElement))
      ));
    },
    handleAdminVideoFullscreenStart() {
      this.adminVideoFullscreen = true;
    },
    handleAdminVideoFullscreenChange() {
      this.adminVideoFullscreen = this.isAdminVideoInFullscreen();
    },
    async toggleAdminVideoFullscreen() {
      if (!this.isAdminVideoPlayable(this.adminSelectedVideo)) return;
      if (this.adminVideoFullscreen || this.isAdminVideoInFullscreen()) {
        await this.exitAdminVideoFullscreen();
        return;
      }
      const frame = this.$refs.adminVideoFrame;
      const player = this.$refs.adminVideoPlayer;
      try {
        const requestFullscreen = frame?.requestFullscreen || frame?.webkitRequestFullscreen;
        if (typeof requestFullscreen === "function") {
          const result = requestFullscreen.call(frame);
          if (result && typeof result.then === "function") await result;
          this.handleAdminVideoFullscreenChange();
          return;
        }
        if (typeof player?.webkitEnterFullscreen === "function") {
          player.webkitEnterFullscreen();
          this.adminVideoFullscreen = true;
          return;
        }
        this.adminVideoPlaybackError = "当前浏览器不支持全屏播放。";
      } catch (_) {
        this.adminVideoFullscreen = false;
        this.adminVideoPlaybackError = "无法进入全屏播放，请检查浏览器权限后重试。";
      }
    },
    async exitAdminVideoFullscreen() {
      const player = this.$refs?.adminVideoPlayer;
      try {
        const fullscreenElement = this.getAdminVideoFullscreenElement();
        const exitFullscreen = typeof document === "undefined"
          ? null
          : document.exitFullscreen || document.webkitExitFullscreen;
        if (fullscreenElement && typeof exitFullscreen === "function") {
          const result = exitFullscreen.call(document);
          if (result && typeof result.then === "function") await result;
        } else if (typeof player?.webkitExitFullscreen === "function") {
          player.webkitExitFullscreen();
        }
      } catch (_) {
        // 关闭面板时退出全屏失败不应阻塞当前大屏操作。
      }
      this.adminVideoFullscreen = false;
    },
    logoutProjectAdmin(options) {
      this.adminDispatchRequest = null; this.adminDispatchBusy = false;
      this.adminDispatchError = ""; this.adminDispatchNotice = "";
      this.adminDispatchTitle = ""; this.adminDispatchHours = 24;
      this.closeAdminVideoCenter({ resumeDispatch: false });
      this.adminSession = null;
      this.adminVideos = [];
      this.adminVideosLoaded = false;
      this.adminVideosError = "";
      this.adminVideoSearch = "";
      this.adminSelectedVideoId = "";
      this.adminLoginForm.password = "";
      if (options?.resumeDispatch !== false) return this.resumeDispatchIfVisible();
    },
    expireProjectAdminSession() {
      this.logoutProjectAdmin({ resumeDispatch: false });
      this.adminLoginError = "登录已失效，请重新登录后查看视频。";
      this.adminLoginOpen = true;
      this.$nextTick(() => this.$refs.adminLoginUsername?.focus());
    },
    async loadAdminVideos() {
      if (!this.adminSession?.token || this.adminVideosBusy) return;
      const activeToken = this.adminSession.token;
      this.adminVideosBusy = true;
      this.adminVideosError = "";
      try {
        const data = await this.requestScreenAdminApi("/api/v1/admin/training-resources?type=VIDEO");
        if (this.adminSession?.token !== activeToken) return;
        this.adminVideos = Array.isArray(data)
          ? data.filter((video) => String(video?.type || "").toUpperCase() === "VIDEO")
          : [];
        this.adminVideosLoaded = true;
        if (!this.adminVideos.some((video) => video.resourceId === this.adminSelectedVideoId)) {
          this.adminSelectedVideoId = this.adminVideos[0]?.resourceId || "";
        }
        this.adminVideoPlaybackError = "";
      } catch (error) {
        if (error?.status === 401) {
          this.expireProjectAdminSession();
          return;
        }
        this.adminVideosError = error?.message || "无法获取项目培训视频。";
      } finally {
        this.adminVideosBusy = false;
      }
    },
    selectAdminVideo(video) {
      if (!video?.resourceId) return;
      this.pauseAdminVideo();
      this.adminSelectedVideoId = video.resourceId;
      this.adminVideoPlaybackError = "";
      this.adminDispatchTitle = video.title || "";
      this.adminDispatchError = ""; this.adminDispatchNotice = "";
    },
    async publishAdminVideoDispatch() {
      if (this.adminDispatchBusy) return;
      this.adminDispatchError = ""; this.adminDispatchNotice = "";
      if (!this.canUseScreen() || !this.deviceId || !this.deviceToken) {
        this.adminDispatchError = "请先点击开始使用，开启本次设备会话后再下发视频。"; return;
      }
      const video = this.adminSelectedVideo;
      if (!this.adminSession?.token || !this.isAdminVideoDispatchable(video)) {
        this.adminDispatchError = "请由项目管理员登录并选择已处理完成的可用视频。"; return;
      }
      const title = (this.adminDispatchTitle || video.title || "").trim();
      const hours = Number(this.adminDispatchHours);
      if (!title || !Number.isInteger(hours) || hours < 1 || hours > 168) {
        this.adminDispatchError = "请填写标题，有效时间须为1至168小时的整数。"; return;
      }
      const request = { requestId: ++this.adminDispatchSequence, token: this.adminSession.token, deviceId: this.deviceId, deviceToken: this.deviceToken };
      const current = () => this.adminDispatchRequest === request.requestId && this.adminSession?.token === request.token
        && this.deviceId === request.deviceId && this.deviceToken === request.deviceToken && this.canUseScreen();
      this.adminDispatchRequest = request.requestId; this.adminDispatchBusy = true;
      try {
        const row = await this.requestScreenAdminApi("/api/v1/admin/screen-video-dispatches", { method: "POST",
          body: JSON.stringify({ deviceId: request.deviceId, resourceId: video.resourceId, title, validHours: hours }) });
        if (!current()) return;
        if (!row?.dispatchId || row.status !== "ACTIVE") throw new Error("未收到发布确认，请刷新后核实。");
        this.adminDispatchNotice = "已发布临时视频。可返回扫码学习查看当前分发码。";
      } catch (error) { if (current()) this.adminDispatchError = error.message || "分发失败，请保留输入重试。"; }
      finally { if (this.adminDispatchRequest === request.requestId) { this.adminDispatchRequest = null; this.adminDispatchBusy = false; } }
    },
    adminVideoIndex(video) {
      const index = this.filteredAdminVideos.findIndex((item) => item.resourceId === video?.resourceId);
      return index >= 0 ? index + 1 : "";
    },
    adminVideoDescriptor(video) {
      const value = [video?.theme, video?.category, this.formatAdminVideoDuration(video)]
        .filter((item) => item && item !== "未设置")
        .join(" / ");
      return value || "未设置主题和分类";
    },
    adminVideoStateTone(video) {
      const state = String(video?.processingStatus || "").trim().toUpperCase();
      if (["READY", "COMPLETED", "SUCCESS"].includes(state)) return "ready";
      if (["PROCESSING", "PENDING", "UPLOADING"].includes(state)) return "processing";
      if (["FAILED", "ERROR"].includes(state)) return "failed";
      return video?.url ? "ready" : "neutral";
    },
    adminVideoStateLabel(video) {
      const state = String(video?.processingStatus || "").trim().toUpperCase();
      const labels = {
        READY: "可播放",
        COMPLETED: "可播放",
        SUCCESS: "可播放",
        PROCESSING: "处理中",
        PENDING: "待处理",
        UPLOADING: "上传中",
        FAILED: "处理失败",
        ERROR: "处理失败",
      };
      return labels[state] || (this.safeAdminVideoUrl(video?.url) ? "已配置" : "未配置");
    },
    safeAdminVideoUrl(value) {
      if (typeof value !== "string" || !value.trim() || value.length > 4096) return "";
      try {
        const base = this.getScreenAdminApiBase() || location.origin;
        const url = new URL(value.trim(), base);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
        return url.href;
      } catch (_) {
        return "";
      }
    },
    isAdminVideoPlayable(video) {
      const state = String(video?.processingStatus || "").trim().toUpperCase();
      return Boolean(this.safeAdminVideoUrl(video?.url))
        && !["PROCESSING", "PENDING", "UPLOADING", "FAILED", "ERROR"].includes(state);
    },
    adminVideoUnavailableReason(video) {
      const state = String(video?.processingStatus || "").trim().toUpperCase();
      if (!this.safeAdminVideoUrl(video?.url)) return "资源尚未配置可播放的视频地址。";
      if (["PROCESSING", "PENDING", "UPLOADING"].includes(state)) return "视频正在处理，请稍后刷新列表。";
      if (["FAILED", "ERROR"].includes(state)) return "视频处理失败，请在项目管理后台重新检查资源。";
      return "当前视频暂不支持在此设备播放。";
    },
    formatAdminVideoDuration(video) {
      const seconds = Number(video?.durationSec || (Number(video?.durationMs || 0) / 1000));
      if (!Number.isFinite(seconds) || seconds <= 0) return "未设置";
      const total = Math.round(seconds);
      const minutes = Math.floor(total / 60);
      const remain = total % 60;
      return minutes ? `${minutes} 分 ${String(remain).padStart(2, "0")} 秒` : `${remain} 秒`;
    },
    handleAdminVideoPlaybackError() {
      this.adminVideoPlaybackError = "视频加载失败，请检查资源文件、网络连接或浏览器格式支持。";
    },
    clearAdminVideoPlaybackError() {
      this.adminVideoPlaybackError = "";
    },
    pauseAdminVideo() {
      const player = this.$refs.adminVideoPlayer;
      if (player && typeof player.pause === "function") player.pause();
    },
    async openAssistant() {
      this.stopDispatchPolling();
      this.closeAdminVideoCenter({ resumeDispatch: false });
      if (this.adminLoginOpen) this.closeAdminLogin({ resumeDispatch: false });
      this.assistantOpen = true;
      this.assistantViewMode = "voice";
      if (!this.assistantMessages.length) this.resetAssistant();
      this.assistantVoiceStatus = "点击开始聆听后即可提问";
      await this.checkAssistantStatus();
    },
    toggleAssistantView() {
      this.assistantViewMode = this.assistantViewMode === "voice" ? "chat" : "voice";
      if (this.assistantViewMode === "chat") {
        this.$nextTick(() => this.$refs.assistantInput?.focus());
      }
    },
    closeAssistant(options) {
      this.assistantOpen = false;
      this.cancelAssistantRequest();
      this.stopAssistantVoice();
      if (options?.resumeDispatch !== false) return this.resumeDispatchIfVisible();
    },
    cancelAssistantRequest() {
      this.assistantRequestId += 1;
      this.assistantAbort?.abort();
      this.assistantAbort = null;
      this.assistantBusy = false;
      this.assistantSpeakingThisTurn = false;
      this.assistantLiveStatus = "";
      this.assistantMessages.forEach((message) => { message.processing = ""; });
    },
    resetAssistant() {
      this.assistantInput = "";
      this.assistantLiveAnswer = "";
      this.assistantLiveStatus = "";
      this.assistantMessages = [{
        role: "assistant",
        content: "你好，我是**丰浩安全培训助手**。我只回答施工和工程安全相关问题，可以协助梳理作业风险和安全培训要点。",
        localOnly: true,
        references: [],
        followUps: [],
      }];
      this.scrollAssistantToLatest();
    },
    async checkAssistantStatus() {
      if (!this.canUseScreen()) return;
      const deviceToken = this.deviceToken;
      try {
        const response = await fetch("/api/v1/assistant/status", { cache: "no-store", headers: this.deviceHeaders() });
        if (!response.ok) {
          const payload = await response.json?.().catch(() => null);
          throw Object.assign(new Error(payload?.error?.message || "问答服务不可用"), { status: response.status, code: payload?.error?.code });
        }
        const status = await response.json();
        if (deviceToken !== this.deviceToken || !this.canUseScreen()) return;
        if (status.configured) {
          this.assistantConnection = "联网问答已配置 · 待实际提问验证";
          this.assistantConnectionMode = "online";
        } else {
          this.assistantConnection = "本地演示 · 未配置联网密钥";
          this.assistantConnectionMode = "demo";
        }
        this.assistantSpeechConfigured = Boolean(status.speech);
        this.setupAssistantVoice();
      } catch (error) {
        if (deviceToken !== this.deviceToken || this.handleAccessError(error)) return;
        const pairingRequired = !this.deviceId || !this.deviceToken || error.status === 401;
        this.assistantConnection = pairingRequired ? "请使用新的大屏访问 token 链接" : "服务暂不可用";
        this.assistantConnectionMode = pairingRequired ? "pairing" : "error";
        this.assistantSpeechConfigured = false;
        this.setupAssistantVoice();
      }
    },
    setupAssistantVoice() {
      if (!this.canUseScreen()) return;
      if (!this.assistantVoice && typeof window.createVoice === "function") {
        const screen = this;
        this.assistantVoice = window.createVoice({
          deviceId: this.deviceId,
          deviceToken: this.deviceToken,
          onInterrupt() { screen.cancelAssistantRequest(); },
          onStateChange(state) {
            screen.setAssistantVoiceState(state);
          },
          onPartialTranscript(text) {
            screen.assistantVoiceStatus = text ? `识别中：${text}` : "正在聆听，请开始提问";
          },
          onFinalTranscript(text) {
            screen.assistantInput = text;
            screen.sendAssistantQuestion();
          },
          onError(scope, message, detail) {
            if (scope === "auth" && screen.handleAccessError({ code: detail?.code })) return;
            screen.assistantVoiceStatus = message || "语音服务暂不可用。";
            if (scope === "mic" || scope === "connection") {
              screen.assistantVoiceListening = false;
              screen.assistantVoiceState = "idle";
            }
          },
        });
      }
      const browserSupported = Boolean(this.assistantVoice?.isAvailable?.());
      this.assistantSpeechEnabled = this.assistantSpeechConfigured && browserSupported;
      if (this.assistantConnectionMode === "pairing") {
        this.assistantVoiceHint = "请使用新的大屏访问 token 链接开启语音问答";
      } else if (this.assistantConnectionMode === "error") {
        this.assistantVoiceHint = "语音服务状态暂无法确认，请稍后重试";
      } else if (!browserSupported) {
        this.assistantVoiceHint = "当前浏览器不支持录音，请使用 Chrome 或 Edge";
      } else if (!this.assistantSpeechConfigured) {
        this.assistantVoiceHint = "语音未启用：服务端缺少语音识别与合成配置";
      } else {
        this.assistantVoiceHint = "回答结束后可继续提问；点击“停止播报”可手动中断";
      }
    },
    setAssistantVoiceState(state) {
      const labels = {
        idle: "语音已关闭",
        listening: "正在聆听，请开始提问",
        recording: "正在识别你的语音…",
        thinking: "正在生成回答…",
        playing: "正在播报，结束后可继续提问",
      };
      this.assistantVoiceState = state || "idle";
      this.assistantVoiceStatus = labels[this.assistantVoiceState] || "语音待命";
      this.assistantVoiceListening = Boolean(this.assistantVoice?.isListening?.());
    },
    async toggleAssistantVoice() {
      if (!this.canUseScreen()) return;
      if (!this.assistantSpeechEnabled || !this.assistantVoice || this.assistantVoiceStarting) return;
      if (this.assistantVoice.isListening()) {
        this.stopAssistantVoice();
        return;
      }
      await this.startAssistantListening();
    },
    async startAssistantListening() {
      if (!this.assistantOpen || !this.assistantSpeechEnabled || !this.assistantVoice || this.assistantVoiceStarting) return false;
      if (this.assistantVoice.isListening()) {
        this.assistantVoiceListening = true;
        return true;
      }
      this.assistantVoiceStarting = true;
      this.assistantVoiceStatus = "正在打开麦克风…";
      try {
        if (this.assistantBusy) this.assistantVoice.beginResponse?.();
        const started = await this.assistantVoice.startListening();
        if (!this.assistantOpen) {
          if (started && this.assistantVoice.isListening()) this.assistantVoice.stopListening();
          return false;
        }
        this.assistantVoiceListening = Boolean(started && this.assistantVoice.isListening());
        if (!started) this.assistantVoiceState = "idle";
        return this.assistantVoiceListening;
      } catch (_) {
        this.assistantVoiceListening = false;
        this.assistantVoiceState = "idle";
        this.assistantVoiceStatus = "无法开启麦克风，请检查权限后重试。";
        return false;
      } finally {
        this.assistantVoiceStarting = false;
      }
    },
    stopAssistantVoice() {
      this.cancelAssistantRequest();
      this.assistantVoice?.stopListening?.();
      this.assistantVoiceListening = false;
      this.assistantVoiceState = "idle";
      this.assistantVoiceStatus = "语音已关闭";
    },
    cancelAssistantSpeech() {
      if (!this.assistantVoice) return;
      this.cancelAssistantRequest();
      this.assistantSpeakingThisTurn = false;
      this.assistantVoice.cancelSpeech();
      this.assistantVoiceStatus = this.assistantVoice.isListening() ? "已停止播报，请继续提问" : "已停止播报";
    },
    async askFollowUp(question) {
      this.assistantInput = String(question || "");
      await this.sendAssistantQuestion();
    },
    async sendAssistantQuestion() {
      if (!this.canUseScreen()) return;
      const question = this.assistantInput.trim();
      if (!question) return;
      if (this.assistantBusy) this.cancelAssistantRequest();
      const requestId = ++this.assistantRequestId;
      const controller = new AbortController();
      this.assistantAbort = controller;
      const userMessage = { role: "user", content: question, references: [], followUps: [] };
      const assistantMessage = { role: "assistant", content: "", processing: "正在理解问题", references: [], followUps: [] };
      this.assistantMessages.push(userMessage, assistantMessage);
      this.assistantInput = "";
      this.assistantLiveAnswer = "";
      this.assistantLiveStatus = assistantMessage.processing;
      this.assistantBusy = true;
      this.assistantVoice?.beginResponse?.();
      this.scrollAssistantToLatest();
      this.assistantSpeakingThisTurn = Boolean(this.assistantVoice && this.assistantSpeechEnabled && this.assistantSpeakReplies);
      try {
        if (this.assistantSpeakingThisTurn) {
          this.assistantVoice.preparePlayback?.();
          const speaking = await this.assistantVoice.beginSpeech(this.assistantSpeechRate);
          if (requestId !== this.assistantRequestId) return;
          if (speaking === false) this.assistantSpeakingThisTurn = false;
        }
        const messages = this.assistantMessages
          .filter((item) => !item.localOnly && (item.role === "user" || (item.role === "assistant" && item.content)))
          .slice(-10)
          .map((item) => ({ role: item.role, content: item.content }));
        const response = await fetch("/api/v1/assistant/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...this.deviceHeaders() },
          body: JSON.stringify({ messages }),
          signal: controller.signal,
        });
        if (requestId !== this.assistantRequestId) return;
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw Object.assign(new Error(payload?.error?.message || "问答服务暂不可用，请稍后重试。"), { status: response.status, code: payload?.error?.code });
        }
        const contentType = response.headers.get("content-type") || "";
        if (contentType.includes("text/event-stream")) {
          await this.readAssistantStream(response, assistantMessage, requestId);
        } else {
          const frame = await response.json();
          if (requestId !== this.assistantRequestId) return;
          this.consumeAssistantFrame(assistantMessage, frame);
        }
        if (requestId !== this.assistantRequestId) return;
        if (!assistantMessage.content) assistantMessage.content = "暂未收到有效回答，请稍后重试。";
        this.assistantLiveAnswer = assistantMessage.content;
        this.assistantLiveStatus = "";
        assistantMessage.processing = "";
        if (this.assistantSpeakingThisTurn) this.assistantVoice.endSpeech();
      } catch (error) {
        if (requestId !== this.assistantRequestId) return;
        if (this.handleAccessError(error)) return;
        if (this.assistantSpeakingThisTurn) this.assistantVoice.cancelSpeech();
        assistantMessage.processing = "";
        assistantMessage.content = `抱歉，本次问答未能完成。**${error?.message || "服务暂不可用，请稍后重试。"}**`;
        this.assistantLiveAnswer = assistantMessage.content;
        this.assistantLiveStatus = "";
        this.assistantConnection = "服务暂不可用";
        this.assistantConnectionMode = "error";
      } finally {
        if (requestId === this.assistantRequestId) {
          this.assistantAbort = null;
          this.assistantSpeakingThisTurn = false;
          this.assistantBusy = false;
          this.assistantVoice?.endResponse?.();
          this.scrollAssistantToLatest();
          this.$nextTick(() => this.$refs.assistantInput?.focus());
        }
      }
    },
    async readAssistantStream(response, message, requestId = this.assistantRequestId) {
      const reader = response.body?.getReader();
      if (!reader) throw new Error("未收到流式问答内容。");
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let done = false;
      while (!done) {
        const packet = await reader.read();
        if (requestId !== this.assistantRequestId) {
          await reader.cancel().catch(() => {});
          return;
        }
        done = packet.done;
        buffer += decoder.decode(packet.value || new Uint8Array(), { stream: !done });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || "";
        blocks.forEach((block) => this.consumeAssistantSseBlock(message, block));
      }
      if (buffer.trim()) this.consumeAssistantSseBlock(message, buffer);
    },
    consumeAssistantSseBlock(message, block) {
      const data = String(block || "").split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (!data || data === "[DONE]") return;
      try {
        this.consumeAssistantFrame(message, JSON.parse(data));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    },
    consumeAssistantFrame(message, frame) {
      if (frame?.error?.message) throw new Error(frame.error.message);
      const choice = frame?.choices?.[0] || {};
      const delta = choice.delta || {};
      if (delta.processing_state?.description) {
        message.processing = delta.processing_state.description;
        this.assistantLiveStatus = message.processing;
      }
      if (delta.content) {
        const content = String(delta.content);
        message.content += content;
        this.assistantLiveAnswer = message.content;
        this.assistantLiveStatus = "";
        message.processing = "";
        if (this.assistantSpeakingThisTurn && this.assistantVoice) this.assistantVoice.pushText(content);
      }
      const references = [...(frame?.references || []), ...(frame?.search_results || [])];
      references.forEach((reference) => {
        const id = reference?.id || reference?.url || reference?.title;
        if (id && !message.references.some((item) => (item?.id || item?.url || item?.title) === id)) message.references.push(reference);
      });
      if (Array.isArray(frame?.follow_ups)) {
        message.followUps = frame.follow_ups
          .map((item) => typeof item === "string" ? item : item?.item || item?.content || item?.text || "")
          .filter(Boolean);
      }
      this.scrollAssistantToLatest();
    },
    formatAssistantMessage(value) {
      return this.escapeAssistantHtml(value)
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\n/g, "<br>");
    },
    escapeAssistantHtml(value) {
      return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\"/g, "&quot;")
        .replace(/'/g, "&#039;");
    },
    safeAssistantUrl(value) {
      try {
        const url = new URL(String(value || ""));
        return url.protocol === "https:" ? url.href : "";
      } catch (_) {
        return "";
      }
    },
    scrollAssistantToLatest() {
      this.$nextTick(() => {
        const chat = this.$refs.assistantChat;
        if (chat) chat.scrollTop = chat.scrollHeight;
        const answer = this.$refs.assistantAnswerStream;
        if (answer) answer.scrollTop = answer.scrollHeight;
      });
    },
  },
});
if (window.FenghaoScreenStartup?.canMount() !== false) {
  screenApp.mount("#screenApp");
  window.FenghaoScreenStartup?.ready();
}
