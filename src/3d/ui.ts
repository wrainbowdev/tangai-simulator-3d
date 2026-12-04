export function mountUI(root: HTMLElement) {
  root.innerHTML = `
    <main id="lounge" class="lounge" aria-label="游戏大厅">
      <div class="lounge-content">
        <div class="lounge-title"><span class="section-label">TANGAI SIMULATOR</span><h2>弹盖大厅</h2><p>选好玩法，再上桌。</p></div>
        <div class="lounge-grid">
          <section id="mode-card" class="lounge-card" aria-label="选择模式">
            <nav class="mode-nav" aria-label="游戏模式">
              <button id="practice-mode" type="button" aria-pressed="true" disabled>练习桌</button>
              <button id="boss-mode" type="button" aria-pressed="false" disabled>魔王模式</button>
              <button id="room-mode" type="button" aria-pressed="false" disabled>私人房间</button>
            </nav>
            <div id="practice-entry" class="mode-entry">
              <h2>练习桌</h2><p class="description">单人练习手指发力、瞄准与碰撞。</p>
              <button id="enter-practice" class="primary" type="button">进入练习</button>
            </div>
            <div id="room-entry" class="mode-entry" hidden>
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
                <p id="duel-seats" class="seat-list" aria-label="房间席位"></p>
                <label id="duel-format" class="duel-format" for="duel-best-of">
                  系列赛 <select id="duel-best-of" aria-label="系列赛局数">
                    <option value="1">一局定胜负</option>
                    <option value="3">三局两胜</option>
                    <option value="5">五局三胜</option>
                    <option value="7">七局四胜</option>
                    <option value="9">九局五胜</option>
                    <option value="11">十一局六胜</option>
                    <option value="13">十三局七胜</option>
                    <option value="15">十五局八胜</option>
                  </select>
                </label>
                <div id="duel-rps" class="duel-rps" hidden>
                  <strong>石头剪刀布 · 定先手</strong>
                  <p id="rps-status" class="description" role="status"></p>
                  <div class="rps-buttons">
                    <button id="rps-rock" type="button">石头</button>
                    <button id="rps-paper" type="button">布</button>
                    <button id="rps-scissors" type="button">剪刀</button>
                  </div>
                </div>
                <button id="ready" class="primary" type="button">准备</button>
                <button id="leave-room" type="button">离开房间</button>
              </div>
              <details id="duel-rules">
                <summary>斯诺克玩法</summary>
                <ul>
                  <li>猜拳决定首次先手。先手和后手的第一杆都必须碰盖且不能落桌；失误复位重弹，不扣分。</li>
                  <li>正常回合击落对手得 5 分；自己落桌由对手得 5 分。计分后重摆时由得分者先开。</li>
                  <li>空杆给对手 1 分，对手可保留落点或让你复位重解。放弃重解，再给对手 5 分并重开。</li>
                  <li>先到 21 分赢本小局；系列赛下一小局由胜者先手。</li>
                </ul>
              </details>
            </div>
            <div id="boss-entry" class="mode-entry" hidden>
              <h2>魔王模式</h2>
              <div class="boss-mode-switch">
                <button id="boss-pass-play" type="button" aria-pressed="true">同屏</button>
                <button id="boss-online-play" type="button" aria-pressed="false">四人联机</button>
              </div>
              <div id="boss-local-entry"><p class="description">四位玩家共用一台设备，轮流操作同一张桌。</p><button id="enter-boss" class="primary" type="button">进入同屏对局</button></div>
              <div id="boss-room-panel" hidden>
                <div id="boss-lobby">
                  <button id="boss-create" class="primary" type="button">创建魔王房</button>
                  <form id="boss-join" class="join">
                    <label for="boss-room-code" class="visually-hidden">魔王房间号</label>
                    <input id="boss-room-code" placeholder="房间号" maxlength="6" required autocomplete="off" autocapitalize="characters">
                    <button type="submit">加入</button>
                  </form>
                </div>
                <div id="boss-room-game" hidden>
                  <div class="room-title"><strong>房间 <span id="boss-active-room"></span></strong>
                    <button id="boss-copy" type="button">复制邀请</button></div>
                  <div id="boss-you" class="description"></div>
                  <div id="boss-seats" aria-label="房间席位"></div>
                  <div id="boss-seat-options" hidden>
                    <label for="boss-demon-seat" class="section-label">指定魔王</label>
                    <select id="boss-demon-seat">
                      <option value="0">席位 1</option><option value="1">席位 2</option>
                      <option value="2">席位 3</option><option value="3">席位 4</option>
                    </select>
                    <button id="boss-random-demon" type="button">随机魔王</button>
                  </div>
                  <div id="boss-order" hidden>
                    <div class="section-label">勇士行动顺位</div>
                    <div id="boss-order-list"></div>
                  </div>
                  <button id="boss-ready" class="primary" type="button">准备</button>
                  <button id="boss-leave" type="button">离开房间</button>
                </div>
              </div>
            </div>
            <p id="lobby-status" class="description lobby-status" role="status">正在加载物理引擎…</p>
          </section>
          <section class="lounge-card profile-card" aria-label="玩家名片">
            <div class="profile-head"><span id="profile-preview" aria-hidden="true">●</span><div><h2>玩家名片</h2><p class="description">在本机自动保存。</p></div></div>
            <label class="profile-field">昵称<input id="profile-name" type="text" placeholder="使用默认昵称" maxlength="32" autocomplete="off"></label>
            <div class="profile-options">
              <label class="profile-field">盖子颜色<select id="profile-color"><option value="">自动分配</option></select></label>
              <label class="profile-field">盖子图标<select id="profile-icon"><option value="">自动分配</option></select></label>
            </div>
            <p class="description">联机时队友也能看见。颜色或图标撞车时，房间会自动分配不同的样式。</p>
          </section>
        </div>
      </div>
    </main>
    <div id="match-screen" hidden>
    <div class="layout">
      <section id="stage" class="stage" tabindex="0" aria-label="球桌操作区">
        <div class="stage-head">
          <span id="view-label" class="view-label">观察视角</span>
          <button id="aim" type="button" class="stage-button" disabled>进入瞄准 <kbd>F</kbd></button>
        </div>
        <div class="stage-foot" aria-label="棋子标记">
          <span id="cap-tag-0"></span><span id="cap-tag-1"></span>
        </div>
      </section>
      <aside class="panel" aria-label="对局信息">
        <section id="practice-panel">
          <label for="scenario" class="section-label">练习场景</label>
          <select id="scenario" disabled></select>
          <p id="scenario-detail" class="description"></p>
        </section>
        <section id="match-room-tools" aria-label="房间操作" hidden>
          <strong>房间 <span id="match-room-code"></span></strong>
          <button id="duel-next-round" class="primary" type="button" hidden>准备下一小局</button>
          <button id="match-rematch" class="primary" type="button" hidden>返回房间再来一局</button>
        </section>
        <section id="duel-decision" aria-label="斯诺克判罚" hidden>
          <strong id="duel-decision-title"></strong><p id="duel-decision-text" class="description"></p>
          <div class="decision-buttons">
            <button id="duel-keep" type="button" hidden>不复位</button>
            <button id="duel-reset" type="button" hidden>复位重解</button>
            <button id="duel-forfeit" type="button" hidden>放弃重解</button>
          </div>
        </section>
        <section id="boss-panel" aria-label="魔王设置" hidden>
          <button id="boss-panel-toggle" type="button" aria-expanded="true" aria-controls="boss-panel-content" hidden>
            <strong>4 人热座</strong><span class="boss-panel-chevron" aria-hidden="true"></span>
          </button>
          <div id="boss-panel-content">
            <div id="boss-local-actions" class="boss-local-actions">
              <button id="boss-reset" type="button">新一局</button>
            </div>
            <div id="boss-setup" hidden>
              <label for="boss-formation" class="section-label">开局阵形</label>
              <select id="boss-formation">
                <option value="line">横排</option><option value="triangle">三角</option>
                <option value="diamond">菱形</option><option value="box">方阵</option>
              </select>
              <p class="description">也可在开放桌沿拖动棋子；四枚须相邻连成一组。</p>
              <button id="boss-confirm" class="primary" type="button">确认摆棋</button>
            </div>
            <div id="boss-revive" hidden>
              <p class="description">点桌面选魔王复活点，或用默认位置。</p>
              <button id="boss-revive-default" type="button">使用默认落点</button>
            </div>
            <details id="boss-rules">
              <summary>模式规则</summary>
              <p>魔王 2 命，对抗 3 位勇士；初始每轮 2 弹，复活后 1 弹。</p>
              <p>第 1 大回合全员禁杀，出界要重弹。勇士在出局后第 2 个大回合从圆柱复活。</p>
              <p>魔王 2 命耗尽，勇士胜；3 位勇士同时出局，魔王胜。</p>
            </details>
          </div>
        </section>
        <section aria-label="手指弹击控制" class="shot-controls">
          <div class="section-label" aria-hidden="true">手指弹击</div>
          <div class="adjustments">
            <div><span>朝向</span><output id="yaw">0.0°</output><button data-adjust="yawLeft" aria-label="向左转">A</button><button data-adjust="yawRight" aria-label="向右转">D</button></div>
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
    <section id="boss-turn" class="boss-turn" aria-label="魔王对局" hidden>
      <strong id="boss-round"></strong><span id="boss-role"></span>
      <div id="boss-lives" class="boss-lives"></div>
      <div id="boss-match-you" hidden></div>
    </section>
    <div class="match-hud" aria-label="对局比分与回合">
      <div id="score" class="score" aria-label="比分">
        <span><i id="score-glyph-0" class="player-dot" aria-hidden="true">●</i> <span id="score-green">0</span></span>
        <span>比</span>
        <span><span id="score-orange">0</span> <i id="score-glyph-1" class="player-dot" aria-hidden="true">Ⅱ</i></span>
      </div>
      <p id="turn" class="description"></p>
      <p id="duel-round" class="description"></p>
    </div>
    <footer>拖拽旋转 · 滚轮缩放 · Tab 俯视 · A/D 点按 0.5°，长按粗调 · Shift 细调</footer>
    </div>
    <header class="site-header">
      <div class="brand"><span class="brand-mark" aria-hidden="true">◉</span><div><h1>Tangai Simulator <span>3D</span></h1><span class="brand-tag">TABLETOP FLICK</span></div></div>
      <nav aria-label="页面操作">
        <button id="back-to-lobby" type="button" hidden>返回大厅</button>
        <button id="fullscreen" type="button" aria-label="进入全屏" title="进入全屏" hidden>⛶</button>
      </nav>
    </header>
`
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
