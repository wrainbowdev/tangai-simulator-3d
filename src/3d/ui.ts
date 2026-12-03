export function mountUI(root: HTMLElement) {
  root.innerHTML = `
    <div class="layout">
      <section id="stage" class="stage" tabindex="0" aria-label="球桌操作区">
        <div class="stage-head">
          <span id="view-label" class="view-label">观察视角</span>
          <button id="aim" type="button" class="stage-button" disabled>进入瞄准 <kbd>F</kbd></button>
        </div>
        <div class="stage-foot" aria-label="棋子标记">
          <span><i class="player-dot green">●</i> 绿盖</span>
          <span><i class="player-dot orange">Ⅱ</i> 橙盖</span>
        </div>
      </section>
      <aside class="panel" aria-label="对局信息">
        <section id="practice-panel">
          <label for="scenario" class="section-label">练习场景</label>
          <select id="scenario" disabled></select>
          <p id="scenario-detail" class="description"></p>
        </section>
        <section id="room-panel" hidden>
          <div id="lobby">
            <h2>1v1 私人房间</h2>
            <button id="create-room" class="primary" type="button">创建房间</button>
            <form id="join-room" class="join">
              <label for="room-code" class="visually-hidden">房间号</label>
              <input id="room-code" placeholder="房间号" maxlength="6" required autocomplete="off" autocapitalize="characters">
              <button type="submit">加入</button>
            </form>
          </div>
          <div id="room-game" hidden>
            <div class="room-title"><h2>房间 <span id="active-room"></span></h2>
              <button id="copy-invite" type="button">复制邀请</button></div>
            <button id="ready" class="primary" type="button">准备</button>
            <button id="leave-room" type="button">离开房间</button>
          </div>
        </section>
        <section aria-label="手指弹击控制" class="shot-controls">
          <div class="section-label" aria-hidden="true">手指弹击</div>
          <div class="adjustments">
            <div><span>朝向</span><output id="yaw">0°</output><button data-adjust="yawLeft" aria-label="向左转">A</button><button data-adjust="yawRight" aria-label="向右转">D</button></div>
            <div><span>施力角</span><output id="pitch">0.0°</output><button data-adjust="pitchDown" aria-label="向下压弹">S</button><button data-adjust="pitchUp" aria-label="向上挑弹">W</button></div>
            <div><span>偏心</span><output id="offset">0%</output><button data-adjust="offsetLeft" aria-label="向左移击打点">Q</button><button data-adjust="offsetRight" aria-label="向右移击打点">E</button></div>
          </div>
          <div class="power-label"><span>力度</span><output id="power-value">0%</output></div>
          <progress id="power" max="1" value="0" aria-label="蓄力"></progress>
          <label id="fixed-control" class="fixed"><input id="fixed" type="checkbox"> 固定力度 <input id="fixed-value" type="range" aria-label="固定力度值" min="5" max="100" value="70" disabled></label>
          <button id="charge" class="primary" type="button" disabled>按住蓄力，松手击打 <kbd>Space</kbd></button>
          <div class="secondary">
            <button id="reset" type="button" disabled>复位 <kbd>R</kbd></button>
            <button id="replay" type="button" disabled>回放 <kbd>V</kbd></button>
          </div>
        </section>
        <div class="activity-feed">
          <p id="status" class="status" role="status">正在加载物理引擎…</p>
          <p id="report" class="report"></p>
        </div>
      </aside>
    </div>
    <header class="site-header">
      <div class="brand"><span class="brand-mark" aria-hidden="true">◉</span><div><h1>Tangai Simulator <span>3D</span></h1><span class="brand-tag">TABLETOP FLICK</span></div></div>
      <nav aria-label="游戏模式">
        <button id="practice-mode" type="button" aria-pressed="true" disabled>练习桌</button>
        <button id="room-mode" type="button" aria-pressed="false" disabled>私人房间</button>
        <button id="fullscreen" type="button" aria-label="进入全屏" title="进入全屏" hidden>⛶</button>
      </nav>
    </header>
    <div class="match-hud" aria-label="对局比分与回合">
      <div id="score" class="score" aria-label="比分">
        <span class="green"><i class="player-dot" aria-hidden="true">●</i> <span id="score-green">0</span></span>
        <span>比</span>
        <span class="orange"><span id="score-orange">0</span> <i class="player-dot" aria-hidden="true">Ⅱ</i></span>
      </div>
      <p id="turn" class="description"></p>
    </div>
    <footer>拖拽旋转 · 滚轮缩放 · Tab 俯视 · Shift 细调</footer>`
  const fullscreen = root.querySelector<HTMLButtonElement>('#fullscreen')!
  fullscreen.hidden = !document.fullscreenEnabled
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement === root ? '退出全屏' : '进入全屏'
    fullscreen.setAttribute('aria-label', label)
    fullscreen.title = label
  })
  fullscreen.addEventListener('click', () => {
    const change = document.fullscreenElement === root ? document.exitFullscreen() : root.requestFullscreen()
    void change.catch(() => { fullscreen.title = '浏览器未允许切换全屏' })
  })
}
