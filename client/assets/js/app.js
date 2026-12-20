'use strict';

/**
 * 小肥美食 xiaofeiwaimai —— 前端单页应用
 * 与后端通过 REST 接口通信，路由采用 hash 模式，刷新不会 404。
 */
(function () {
  const app = document.getElementById('app');
  const headerActions = document.getElementById('header-actions');
  const modalRoot = document.getElementById('modal-root');
  const toastRoot = document.getElementById('toast-root');

  const state = {
    user: null,
    categories: [],
    ready: false,
  };

  const EMOJI_OPTIONS = ['🍲', '🍅', '🌶️', '🍜', '🥟', '🍤', '🐟', '🍰', '🧁', '🍵', '🥐', '🍳', '🥬', '🍄', '🥣', '🍚', '🍖', '🥭', '🍧', '🥗'];
  const GRADIENTS = [
    ['#ffb347', '#ff4e50'],
    ['#ffd166', '#f77f00'],
    ['#c8e6c9', '#5f8d4e'],
    ['#a5d8ff', '#1d6fa5'],
    ['#ffd6a5', '#e76f51'],
    ['#e6d5b8', '#a47148'],
    ['#ffc9d8', '#d6336c'],
    ['#d9f99d', '#4d7c0f'],
  ];
  const FALLBACK_CATEGORIES = ['家常菜', '川菜', '烘焙', '甜品', '汤羹', '早餐', '素食', '海鲜'];

  /* ---------------------------- 通用工具 ---------------------------- */

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function fmtCount(value) {
    const num = Number(value) || 0;
    if (num >= 10000) return (num / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
    if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(num);
  }

  function relTime(iso) {
    const time = new Date(iso).getTime();
    if (!time) return '';
    const diff = Date.now() - time;
    const minute = 60000;
    const hour = 60 * minute;
    const day = 24 * hour;
    if (diff < minute) return '刚刚';
    if (diff < hour) return Math.floor(diff / minute) + ' 分钟前';
    if (diff < day) return Math.floor(diff / hour) + ' 小时前';
    if (diff < 30 * day) return Math.floor(diff / day) + ' 天前';
    const date = new Date(time);
    return (
      date.getFullYear() +
      '-' +
      String(date.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(date.getDate()).padStart(2, '0')
    );
  }

  function coverStyle(cover) {
    const from = (cover && cover.from) || '#ffb347';
    const to = (cover && cover.to) || '#ff6b35';
    return 'background: linear-gradient(135deg, ' + esc(from) + ', ' + esc(to) + ');';
  }

  function toast(message, type) {
    const node = document.createElement('div');
    node.className = 'toast' + (type === 'error' ? ' error' : '');
    node.textContent = message;
    toastRoot.appendChild(node);
    setTimeout(function () {
      node.style.opacity = '0';
      node.style.transform = 'translateY(8px)';
      node.style.transition = 'all .25s ease';
      setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 260);
    }, 2600);
  }

  function parseHash() {
    const raw = (window.location.hash || '#/home').replace(/^#/, '');
    const parts = raw.split('?');
    const query = {};
    if (parts[1]) {
      new URLSearchParams(parts[1]).forEach(function (value, key) {
        query[key] = value;
      });
    }
    const seg = parts[0].split('/').filter(Boolean);
    return { path: '/' + seg.join('/'), seg: seg, query: query };
  }

  function go(hash) {
    if (window.location.hash === hash) render();
    else window.location.hash = hash;
  }

  function loadingBlock(text) {
    return '<div class="loading-block"><span class="spinner"></span><span>' + esc(text || '正在准备厨房…') + '</span></div>';
  }

  function skeletonGrid(count) {
    let html = '<div class="skeleton-grid">';
    for (let i = 0; i < (count || 6); i += 1) html += '<div class="skeleton-card"></div>';
    html += '</div>';
    return html;
  }

  function emptyBox(emoji, title, desc, actionHtml) {
    return (
      '<div class="empty"><span class="empty-emoji">' +
      emoji +
      '</span><h3>' +
      esc(title) +
      '</h3><p>' +
      esc(desc) +
      '</p>' +
      (actionHtml || '') +
      '</div>'
    );
  }

  function ensureLogin() {
    if (state.user) return true;
    toast('登录后才能操作哦', 'error');
    openAuthModal('login');
    return false;
  }

  /* ---------------------------- 头部区域 ---------------------------- */

  function renderHeader() {
    if (state.user) {
      headerActions.innerHTML =
        (state.user.role === 'merchant'
          ? '<a class="btn btn-soft btn-sm" href="#/merchant-console">🏪 商户端</a>'
          : '') +
        '<div class="user-chip">' +
        '<button data-action="toggle-user-menu" aria-haspopup="true">' +
        '<span class="avatar">' +
        esc(state.user.avatar) +
        '</span>' +
        '<span>' +
        esc(state.user.nickname) +
        '</span>' +
        '</button>' +
        '<div class="user-menu" id="user-menu">' +
        '<a href="#/me">我的主页</a>' +
        '<a href="#/orders">我的订单</a>' +
        (state.user.role === 'merchant' ? '<a href="#/merchant-console">🏪 商户控制台</a>' : '') +
        '<a href="#/publish">发布菜谱</a>' +
        '<a href="#/me?tab=favorites">我的收藏</a>' +
        '<hr />' +
        '<button data-action="logout">退出登录</button>' +
        '</div>' +
        '</div>';
    } else {
      headerActions.innerHTML =
        '<button class="btn btn-ghost btn-sm" data-action="open-auth" data-mode="login">登录</button>' +
        '<button class="btn btn-primary btn-sm" data-action="open-auth" data-mode="register">注册</button>';
    }
  }

  function updateNav(route) {
    const path = route.path;
    const links = document.querySelectorAll('[data-nav]');
    Array.prototype.forEach.call(links, function (link) {
      const nav = link.getAttribute('data-nav');
      let active = false;
      if (nav === '/home') active = path === '/home' || path === '/';
      else if (nav === '/recipes') active = path === '/recipes';
      else if (nav === '/rank') active = path === '/rank';
      else if (nav === '/publish') active = path === '/publish';
      else if (nav === '/me') active = path === '/me' || path === '/publish';
      else if (nav === '/takeout') {
        active =
          path === '/takeout' ||
          path === '/checkout' ||
          path === '/orders' ||
          path === '/addresses' ||
          path.indexOf('/merchant/') === 0 ||
          path.indexOf('/pay/') === 0 ||
          path.indexOf('/order/') === 0;
      }
      link.classList.toggle('active', active);
    });
  }

  async function loadMe() {
    if (!window.Api.hasToken()) {
      state.user = null;
      return;
    }
    try {
      const data = await window.Api.get('/api/me');
      state.user = data.user;
    } catch (err) {
      state.user = null;
      if (err.status === 401) window.Api.setToken('');
    }
  }

  /* ---------------------------- 卡片组件 ---------------------------- */

  function recipeCard(recipe) {
    const cover = recipe.cover || {};
    return (
      '<article class="recipe-card">' +
      '<a class="card-cover" href="#/recipe/' + recipe.id + '" style="' + coverStyle(cover) + '">' +
      '<span class="card-cat">' + esc(recipe.category) + '</span>' +
      '<span class="card-time">⏱ ' + recipe.timeMinutes + ' 分钟</span>' +
      '<span class="cover-emoji">' + esc(cover.emoji || '🍽️') + '</span>' +
      '</a>' +
      '<div class="card-body">' +
      '<a href="#/recipe/' + recipe.id + '"><h3 class="card-title">' + esc(recipe.title) + '</h3></a>' +
      '<p class="card-summary">' + esc(recipe.summary) + '</p>' +
      '<div class="card-meta">' +
      '<span>' + esc(recipe.difficulty) + '</span><i class="dot"></i>' +
      '<span>' + esc(recipe.servings) + '</span><i class="dot"></i>' +
      '<span>🔥 ' + fmtCount(recipe.likes) + '</span>' +
      '</div>' +
      '<div class="card-footer">' +
      '<a class="author" href="#/user/' + recipe.author.id + '">' +
      '<span class="avatar sm">' + esc(recipe.author.avatar) + '</span>' +
      esc(recipe.author.nickname) +
      '</a>' +
      '<span class="stat-line"><span>💬 ' + recipe.commentCount + '</span><span>⭐ ' + recipe.favorites + '</span></span>' +
      '</div>' +
      '</div>' +
      '</article>'
    );
  }

  function latestItem(recipe) {
    return (
      '<a class="latest-item" href="#/recipe/' + recipe.id + '">' +
      '<span class="latest-thumb" style="' + coverStyle(recipe.cover) + '">' + esc(recipe.cover.emoji) + '</span>' +
      '<span class="latest-info"><strong>' + esc(recipe.title) + '</strong>' +
      '<span>' + esc(recipe.author.nickname) + ' · ' + relTime(recipe.createdAt) + ' · ' + esc(recipe.category) + '</span></span>' +
      '</a>'
    );
  }

  /* ---------------------------- 首页 ------------------------------- */

  async function viewHome() {
    app.innerHTML = skeletonGrid(6);
    const results = await Promise.all([
      window.Api.get('/api/stats'),
      window.Api.get('/api/categories'),
      window.Api.get('/api/recipes?sort=hot&pageSize=6'),
      window.Api.get('/api/recipes?sort=new&pageSize=4'),
    ]);
    const stats = results[0];
    const categories = results[1].items;
    const hot = results[2].items;
    const latest = results[3].items;
    state.categories = categories;

    const chips = categories
      .map(function (item) {
        return (
          '<a class="chip" href="#/recipes?category=' + encodeURIComponent(item.name) + '">' +
          '<span>' + esc(item.emoji) + '</span>' + esc(item.name) +
          '<small>' + item.count + '</small></a>'
        );
      })
      .join('');

    app.innerHTML =
      '<section class="hero">' +
      '<div class="hero-copy">' +
      '<span class="hero-tag">🍴 每天一道，认真吃饭</span>' +
      '<h1 class="hero-title">把每一顿饭，做成<br /><em>值得分享</em>的小确幸</h1>' +
      '<p class="hero-sub">在这里记录家常味道，跟着步骤复刻，也把你的拿手菜分享给下一位厨师。</p>' +
      '<form class="hero-search" data-action="hero-search" role="search">' +
      '<input name="q" placeholder="今天想吃点什么？试试“番茄”或“快手”" aria-label="搜索菜谱" />' +
      '<button type="submit">找菜谱</button>' +
      '</form>' +
      '<div class="hero-stats">' +
      '<div><strong>' + stats.recipes + '</strong><span>道菜谱</span></div>' +
      '<div><strong>' + stats.users + '</strong><span>位厨师</span></div>' +
      '<div><strong>' + fmtCount(stats.likes) + '</strong><span>次点赞</span></div>' +
      '<div><strong>' + stats.comments + '</strong><span>条讨论</span></div>' +
      '</div>' +
      '</div>' +
      '<div class="hero-emoji">🍜</div>' +
      '</section>' +

      '<a class="home-takeout" href="#/takeout">' +
      '<div><span class="home-takeout-tag">🛵 小肥外卖</span>' +
      '<h2>不想做饭？附近好店热菜到家</h2>' +
      '<p>在线点单 · 模拟支付 · 骑手实时配送跟踪</p></div>' +
      '<span class="home-takeout-btn">去点外卖 →</span>' +
      '</a>' +

      '<section class="section">' +
      '<div class="section-head"><div><h2>按口味逛逛</h2><p>' + categories.length + ' 个分类，覆盖一日三餐</p></div>' +
      '<a class="section-more" href="#/recipes">全部菜谱 →</a></div>' +
      '<div class="chip-row">' + chips + '</div>' +
      '</section>' +

      '<section class="section">' +
      '<div class="section-head"><div><h2>今日热门</h2><p>社区里最近被反复翻牌的味道</p></div>' +
      '<a class="section-more" href="#/recipes?sort=hot">查看全部 →</a></div>' +
      '<div class="recipe-grid">' + hot.map(recipeCard).join('') + '</div>' +
      '</section>' +

      '<section class="section">' +
      '<div class="section-head"><div><h2>最新上桌</h2><p>刚刚出锅的灵感</p></div>' +
      '<a class="section-more" href="#/recipes?sort=new">更多新菜 →</a></div>' +
      '<div class="latest-list">' + latest.map(latestItem).join('') + '</div>' +
      '</section>' +

      '<section class="section"><div class="tips-card">' +
      '<h4>👩‍🍳 你也可以成为主厨</h4>' +
      '<p>注册后即可发布菜谱、收藏喜欢的味道、在评论区和其他厨友交流。所有菜谱都支持按食材、标签与作者搜索。</p>' +
      '<div class="action-bar" style="margin-top:14px;max-width:360px;">' +
      '<a class="action-btn" href="#/publish">✍️ 发布菜谱</a>' +
      '<a class="action-btn" href="#/rank">🏆 看看排行</a>' +
      '</div>' +
      '</div></section>';
  }

  /* ---------------------------- 发现页 ----------------------------- */

  function exploreLink(query, overrides) {
    const merged = Object.assign({}, query, overrides || {});
    const params = new URLSearchParams();
    if (merged.category) params.set('category', merged.category);
    if (merged.q) params.set('q', merged.q);
    if (merged.sort) params.set('sort', merged.sort);
    if (merged.page && merged.page !== '1') params.set('page', merged.page);
    const str = params.toString();
    return '#/recipes' + (str ? '?' + str : '');
  }

  function pagination(data, query) {
    if (!data.totalPages || data.totalPages <= 1) return '';
    let html = '<div class="pagination">';
    html +=
      '<button data-page="' + (data.page - 1) + '" ' + (data.page <= 1 ? 'disabled' : '') + '>上一页</button>';
    const start = Math.max(1, data.page - 2);
    const end = Math.min(data.totalPages, start + 4);
    for (let i = start; i <= end; i += 1) {
      html += '<button data-page="' + i + '" class="' + (i === data.page ? 'active' : '') + '">' + i + '</button>';
    }
    html +=
      '<button data-page="' + (data.page + 1) + '" ' + (data.page >= data.totalPages ? 'disabled' : '') + '>下一页</button>';
    html += '</div>';
    return html;
  }

  async function viewExplore(query) {
    app.innerHTML = skeletonGrid(9);
    const sort = query.sort || 'hot';
    const page = query.page || '1';
    const params = new URLSearchParams();
    params.set('sort', sort);
    params.set('page', page);
    params.set('pageSize', '9');
    if (query.category) params.set('category', query.category);
    if (query.q) params.set('q', query.q);

    const results = await Promise.all([window.Api.get('/api/categories'), window.Api.get('/api/recipes?' + params.toString())]);
    const categories = results[0].items;
    const data = results[1];
    state.categories = categories;

    const sortOptions = [
      { key: 'hot', label: '综合热门' },
      { key: 'new', label: '最新发布' },
      { key: 'likes', label: '最多点赞' },
      { key: 'quick', label: '最快出锅' },
    ];

    const catChips =
      '<a class="chip ' + (!query.category ? 'active' : '') + '" href="' + exploreLink(query, { category: '', page: '1' }) + '">全部</a>' +
      categories
        .map(function (item) {
          return (
            '<a class="chip ' + (query.category === item.name ? 'active' : '') + '" href="' +
            exploreLink(query, { category: item.name, page: '1' }) +
            '">' + esc(item.emoji) + ' ' + esc(item.name) + '<small>' + item.count + '</small></a>'
          );
        })
        .join('');

    const sortButtons = sortOptions
      .map(function (option) {
        return (
          '<button class="' + (sort === option.key ? 'active' : '') + '" data-sort="' + option.key + '">' +
          option.label + '</button>'
        );
      })
      .join('');

    const title = query.q ? '搜索：' + query.q : query.category ? query.category + '菜谱' : '全部菜谱';

    app.innerHTML =
      '<div class="page-head"><h1>' + esc(title) + '</h1>' +
      '<p>' + (query.q ? '找到 ' + data.total + ' 个相关结果' : '共 ' + data.total + ' 道菜谱，慢慢挑一道今晚做') + '</p></div>' +
      '<div class="chip-row">' + catChips + '</div>' +
      '<div class="toolbar"><div class="toolbar-left"><div class="sort-group">' + sortButtons + '</div></div>' +
      '<span class="result-count">第 ' + data.page + ' / ' + data.totalPages + ' 页</span></div>' +
      (data.items.length
        ? '<div class="recipe-grid">' + data.items.map(recipeCard).join('') + '</div>' + pagination(data, query)
        : emptyBox('🍽️', '还没有匹配的菜谱', '换个关键词，或者试试其他分类吧', '<a class="btn btn-primary" href="#/recipes">回到全部菜谱</a>'));

    app.querySelectorAll('[data-sort]').forEach(function (button) {
      button.addEventListener('click', function () {
        go(exploreLink(query, { sort: button.getAttribute('data-sort'), page: '1' }));
      });
    });
    app.querySelectorAll('[data-page]').forEach(function (button) {
      button.addEventListener('click', function () {
        if (button.disabled) return;
        go(exploreLink(query, { page: button.getAttribute('data-page') }));
      });
    });
  }

  /* ---------------------------- 详情页 ----------------------------- */

  function commentItem(comment, canDelete) {
    return (
      '<li class="comment-item">' +
      '<span class="avatar">' + esc(comment.user.avatar) + '</span>' +
      '<div class="comment-body">' +
      '<div class="comment-head"><strong>' + esc(comment.user.nickname) + '</strong><time>' + relTime(comment.createdAt) + '</time></div>' +
      '<p class="comment-text">' + esc(comment.content) + '</p>' +
      '<div class="comment-actions">' +
      '<button data-action="like-comment" data-id="' + comment.id + '" class="' + (comment.liked ? 'active' : '') + '">' +
      '❤️ <span data-count>' + comment.likes + '</span></button>' +
      (canDelete ? '<button data-action="delete-comment" data-id="' + comment.id + '">删除</button>' : '') +
      '</div></div></li>'
    );
  }

  async function viewDetail(id) {
    app.innerHTML = loadingBlock('正在摆盘…');
    const results = await Promise.all([
      window.Api.get('/api/recipes/' + encodeURIComponent(id)),
      window.Api.get('/api/recipes/' + encodeURIComponent(id) + '/comments'),
    ]);
    const recipe = results[0];
    const comments = results[1];

    const commentForm = state.user
      ? '<form class="comment-form" data-action="comment-submit" data-id="' + recipe.id + '">' +
        '<span class="avatar">' + esc(state.user.avatar) + '</span>' +
        '<textarea name="content" maxlength="500" placeholder="说说你做完的感受，或者问问细节…"></textarea>' +
        '<button class="btn btn-primary" type="submit">发布</button></form>'
      : '<div class="comment-form"><span class="avatar">🔒</span>' +
        '<div style="flex:1;color:var(--muted);font-size:13.5px;">登录后就能和其他厨友一起讨论这道菜</div>' +
        '<button class="btn btn-ghost btn-sm" data-action="open-auth" data-mode="login">去登录</button></div>';

    const commentList = comments.items.length
      ? '<ul class="comment-list">' +
        comments.items
          .map(function (comment) {
            const canDelete = state.user && (state.user.id === comment.user.id || recipe.isOwner);
            return commentItem(comment, Boolean(canDelete));
          })
          .join('') +
        '</ul>'
      : '<p style="color:var(--muted);font-size:13.5px;">还没有人留言，来做第一个吧。</p>';

    app.innerHTML =
      '<section class="detail-cover" style="' + coverStyle(recipe.cover) + '">' +
      '<div class="detail-cover-text">' +
      '<div class="crumbs"><a href="#/home">首页</a> / <a href="#/recipes?category=' +
      encodeURIComponent(recipe.category) + '">' + esc(recipe.category) + '</a></div>' +
      '<h1>' + esc(recipe.title) + '</h1>' +
      '<div class="detail-tags"><span>' + esc(recipe.difficulty) + '</span><span>⏱ ' + recipe.timeMinutes +
      ' 分钟</span><span>🍽 ' + esc(recipe.servings) + '</span>' +
      recipe.tags.map(function (tag) { return '<span>#' + esc(tag) + '</span>'; }).join('') +
      '</div></div>' +
      '<div class="cover-big-emoji">' + esc(recipe.cover.emoji) + '</div>' +
      '</section>' +

      '<div class="detail-layout"><div>' +
      '<div class="panel"><h2 class="panel-title">🍳 关于这道菜</h2>' +
      '<p style="margin:0 0 18px;color:var(--ink-soft);line-height:1.8;">' + esc(recipe.summary) + '</p>' +
      '<div class="meta-grid">' +
      '<div class="meta-cell"><span>用时</span><strong>' + recipe.timeMinutes + ' 分钟</strong></div>' +
      '<div class="meta-cell"><span>难度</span><strong>' + esc(recipe.difficulty) + '</strong></div>' +
      '<div class="meta-cell"><span>份量</span><strong>' + esc(recipe.servings) + '</strong></div>' +
      '<div class="meta-cell"><span>热量（约）</span><strong>' + (recipe.calories || 0) + ' kcal</strong></div>' +
      '</div>' +
      '<div class="stat-line" style="gap:18px;">' +
      '<span>👀 ' + fmtCount(recipe.views) + ' 次浏览</span>' +
      '<span>❤️ ' + fmtCount(recipe.likes) + ' 点赞</span>' +
      '<span>⭐ ' + recipe.favorites + ' 收藏</span>' +
      '<span>💬 ' + recipe.commentCount + ' 条讨论</span>' +
      '</div></div>' +

      '<div class="panel"><h2 class="panel-title">🧺 食材清单 <small>' + recipe.ingredients.length + ' 种</small></h2>' +
      '<ul class="ingredient-list">' +
      recipe.ingredients.map(function (item) {
        return '<li><b>' + esc(item.name) + '</b><span>' + esc(item.amount) + '</span></li>';
      }).join('') +
      '</ul></div>' +

      '<div class="panel"><h2 class="panel-title">👩‍🍳 烹饪步骤 <small>共 ' + recipe.steps.length + ' 步</small></h2>' +
      '<ol class="step-list">' +
      recipe.steps.map(function (step, index) {
        return '<li class="step-item"><span class="step-no">' + (index + 1) + '</span><p>' + esc(step) + '</p></li>';
      }).join('') +
      '</ol></div>' +

      '<div class="panel" id="comments-panel"><h2 class="panel-title">💬 厨友讨论 <small>共 ' + comments.total + ' 条</small></h2>' +
      commentForm + commentList + '</div>' +
      '</div>' +

      '<aside class="sidebar">' +
      '<div class="author-card">' +
      '<div class="avatar lg">' + esc(recipe.author.avatar) + '</div>' +
      '<h3>' + esc(recipe.author.nickname) + '</h3>' +
      '<p class="author-bio">' + esc(recipe.author.bio || '这位厨师还没有写下签名。') + '</p>' +
      '<a class="btn btn-ghost btn-sm" href="#/user/' + recipe.author.id + '">查看 TA 的全部菜谱</a>' +
      '<div class="author-stats">' +
      '<div><strong>' + recipe.author.stats.recipes + '</strong>菜谱</div>' +
      '<div><strong>' + fmtCount(recipe.author.stats.likesReceived) + '</strong>获赞</div>' +
      '<div><strong>' + fmtCount(recipe.author.stats.favoritesReceived) + '</strong>被收藏</div>' +
      '</div></div>' +

      '<div class="action-bar">' +
      '<button class="action-btn ' + (recipe.liked ? 'active' : '') + '" data-action="like" data-id="' + recipe.id + '">' +
      '<span class="icon">' + (recipe.liked ? '❤️' : '🤍') + '</span><span data-count>' + fmtCount(recipe.likes) + '</span></button>' +
      '<button class="action-btn ' + (recipe.favorited ? 'active' : '') + '" data-action="favorite" data-id="' + recipe.id + '">' +
      '<span class="icon">' + (recipe.favorited ? '⭐' : '☆') + '</span><span data-count>' + recipe.favorites + '</span></button>' +
      '<button class="action-btn" data-action="share">🔗 分享</button>' +
      '</div>' +

      (recipe.isOwner
        ? '<div class="action-bar"><a class="action-btn" href="#/publish">✍️ 再写一道</a>' +
          '<button class="action-btn" data-action="delete-recipe" data-id="' + recipe.id + '">🗑️ 删除这道菜谱</button></div>'
        : '') +

      '<div class="tips-card"><h4>💡 小贴士</h4>' +
      '<p>做菜前先把食材全部称量备好，火候和时间会更从容。做完记得回来留言，让作者知道你成功了。</p></div>' +
      '</aside></div>';
  }

  /* ---------------------------- 排行榜 ----------------------------- */

  async function viewRank(query) {
    const type = query.type || 'hot';
    app.innerHTML = loadingBlock('正在统计榜单…');
    const data = await window.Api.get('/api/rankings?type=' + encodeURIComponent(type));

    const tabs = [
      { key: 'hot', label: '综合热度' },
      { key: 'favorite', label: '最多收藏' },
      { key: 'new', label: '最新上桌' },
      { key: 'quick', label: '最快出锅' },
    ];

    const items = data.items
      .map(function (recipe, index) {
        const score = type === 'favorite' ? recipe.favorites : type === 'quick' ? recipe.timeMinutes : recipe.likes;
        const label = type === 'favorite' ? '收藏' : type === 'quick' ? '分钟' : '点赞';
        return (
          '<a class="rank-item" href="#/recipe/' + recipe.id + '">' +
          '<span class="rank-no">' + (index + 1) + '</span>' +
          '<span class="rank-thumb" style="' + coverStyle(recipe.cover) + '">' + esc(recipe.cover.emoji) + '</span>' +
          '<div class="rank-info"><strong>' + esc(recipe.title) + '</strong>' +
          '<p>' + esc(recipe.author.nickname) + ' · ' + esc(recipe.category) + ' · ' + esc(recipe.difficulty) +
          ' · ' + relTime(recipe.createdAt) + '</p></div>' +
          '<div class="rank-score"><strong>' + fmtCount(score) + '</strong><span>' + label + '</span></div>' +
          '</a>'
        );
      })
      .join('');

    app.innerHTML =
      '<div class="page-head"><h1>排行榜</h1><p>根据点赞、收藏、浏览与讨论综合计算，每天更新</p></div>' +
      '<div class="tabs">' +
      tabs
        .map(function (tab) {
          return '<button class="' + (type === tab.key ? 'active' : '') + '" data-rank="' + tab.key + '">' + tab.label + '</button>';
        })
        .join('') +
      '</div>' +
      '<div class="rank-list">' + (items || emptyBox('🏆', '榜单还在准备中', '先去看看其他菜谱吧')) + '</div>';

    app.querySelectorAll('[data-rank]').forEach(function (button) {
      button.addEventListener('click', function () {
        go('#/rank?type=' + button.getAttribute('data-rank'));
      });
    });
  }

  /* ---------------------------- 个人主页 ---------------------------- */

  function profileHero(user, extraActions) {
    return (
      '<section class="profile-hero">' +
      '<div class="avatar lg">' + esc(user.avatar) + '</div>' +
      '<div class="profile-info">' +
      '<h1>' + esc(user.nickname) + (user.isSelf ? '<small>这是你</small>' : '') + '</h1>' +
      '<p>' + esc(user.bio || '这位厨师还没有写下签名。') + '　📍 ' + esc(user.location || '未知星球') + '</p>' +
      '<div class="profile-stats">' +
      '<div><strong>' + user.stats.recipes + '</strong><span>菜谱</span></div>' +
      '<div><strong>' + fmtCount(user.stats.likesReceived) + '</strong><span>获赞</span></div>' +
      '<div><strong>' + fmtCount(user.stats.favoritesReceived) + '</strong><span>被收藏</span></div>' +
      '</div></div>' +
      (extraActions || '') +
      '</section>'
    );
  }

  async function viewUser(id) {
    app.innerHTML = loadingBlock();
    const data = await window.Api.get('/api/users/' + encodeURIComponent(id));
    app.innerHTML =
      profileHero(data.user) +
      '<div class="section-head"><div><h2>' + esc(data.user.nickname) + ' 的菜谱</h2><p>共 ' +
      data.recipes.length + ' 道</p></div></div>' +
      (data.recipes.length
        ? '<div class="recipe-grid">' + data.recipes.map(recipeCard).join('') + '</div>'
        : emptyBox('🍳', '还没有发布菜谱', '等 TA 的第一道菜出锅'));
  }

  async function viewMe(query) {
    if (!state.user) {
      app.innerHTML = emptyBox(
        '🔐',
        '登录后查看你的厨房',
        '登录即可管理作品、收藏与点赞记录',
        '<button class="btn btn-primary" data-action="open-auth" data-mode="login">登录 / 注册</button>'
      );
      return;
    }
    const tab = query.tab === 'favorites' ? 'favorites' : query.tab === 'likes' ? 'likes' : 'recipes';
    const endpoint = tab === 'favorites' ? '/api/me/favorites' : tab === 'likes' ? '/api/me/likes' : '/api/me/recipes';
    app.innerHTML = loadingBlock();
    const results = await Promise.all([window.Api.get('/api/me'), window.Api.get(endpoint)]);
    const me = results[0];
    const list = results[1];
    state.user = me.user;

    const tabs = [
      { key: 'recipes', label: '我的作品（' + me.counts.recipes + '）' },
      { key: 'favorites', label: '我的收藏（' + me.counts.favorites + '）' },
      { key: 'likes', label: '我赞过的（' + me.counts.likes + '）' },
    ];

    let body;
    if (list.items.length) {
      body = '<div class="recipe-grid">' + list.items.map(recipeCard).join('') + '</div>';
    } else if (tab === 'recipes') {
      body = emptyBox('✍️', '你还没有发布菜谱', '把最近做得好吃的那道菜写下来吧', '<a class="btn btn-primary" href="#/publish">去发布第一道菜</a>');
    } else if (tab === 'favorites') {
      body = emptyBox('⭐', '收藏夹还是空的', '在菜谱详情页点击收藏，这里就会出现');
    } else {
      body = emptyBox('🤍', '还没有点赞记录', '给喜欢的菜谱点个赞吧');
    }

    app.innerHTML =
      profileHero(state.user, '<a class="btn btn-primary" href="#/publish">发布新菜谱</a>') +
      '<div class="tabs">' +
      tabs
        .map(function (item) {
          return '<button data-me-tab="' + item.key + '" class="' + (tab === item.key ? 'active' : '') + '">' + item.label + '</button>';
        })
        .join('') +
      '</div>' + body;

    app.querySelectorAll('[data-me-tab]').forEach(function (button) {
      button.addEventListener('click', function () {
        go('#/me?tab=' + button.getAttribute('data-me-tab'));
      });
    });
  }

  /* ---------------------------- 发布菜谱 ---------------------------- */

  function ingredientRow() {
    return (
      '<div class="ing-row">' +
      '<input data-role="ing-name" maxlength="40" placeholder="食材名，例如：番茄" />' +
      '<input data-role="ing-amount" maxlength="40" placeholder="用量，例如：2 个" />' +
      '<button type="button" class="row-remove" data-action="remove-row" aria-label="删除这一行">×</button>' +
      '</div>'
    );
  }

  function stepRow(index) {
    return (
      '<div class="step-row">' +
      '<span class="step-index">' + index + '</span>' +
      '<textarea data-role="step-text" maxlength="500" placeholder="第 ' + index + ' 步…"></textarea>' +
      '<button type="button" class="row-remove" data-action="remove-row" aria-label="删除这一行">×</button>' +
      '</div>'
    );
  }

  function renumberSteps() {
    const rows = app.querySelectorAll('#step-rows .step-row');
    Array.prototype.forEach.call(rows, function (row, index) {
      const badge = row.querySelector('.step-index');
      const textarea = row.querySelector('[data-role="step-text"]');
      if (badge) badge.textContent = String(index + 1);
      if (textarea) textarea.setAttribute('placeholder', '第 ' + (index + 1) + ' 步…');
    });
  }

  function viewPublish() {
    if (!state.user) {
      app.innerHTML = emptyBox(
        '🔐',
        '登录后才能发布菜谱',
        '注册一个账号，就可以把你的拿手菜分享给大家',
        '<button class="btn btn-primary" data-action="open-auth" data-mode="login">登录 / 注册</button>'
      );
      return;
    }

    const categories = state.categories.length ? state.categories.map(function (item) { return item.name; }) : FALLBACK_CATEGORIES;

    app.innerHTML =
      '<div class="page-head"><h1>发布菜谱</h1><p>把你的拿手菜写下来，或许就是别人的今晚菜单</p></div>' +
      '<form class="form-card" data-action="publish-submit" data-emoji="🍲" data-from="#ffb347" data-to="#ff4e50">' +
      '<div class="form-section"><h3>📝 基础信息</h3>' +
      '<div class="form-grid">' +
      '<div class="field"><label>菜谱名称 <em>*</em></label><input name="title" maxlength="60" placeholder="例如：番茄牛腩煲" /></div>' +
      '<div class="field"><label>分类 <em>*</em></label><select name="category">' +
      categories.map(function (name) { return '<option value="' + esc(name) + '">' + esc(name) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label>难度</label><select name="difficulty"><option>简单</option><option>中等</option><option>进阶</option></select></div>' +
      '<div class="field"><label>用时（分钟）</label><input name="timeMinutes" type="number" min="1" max="1440" value="30" /></div>' +
      '<div class="field"><label>份量</label><input name="servings" maxlength="16" value="2 人份" /></div>' +
      '<div class="field"><label>热量（kcal，可填 0）</label><input name="calories" type="number" min="0" max="9999" value="0" /></div>' +
      '</div>' +
      '<div class="field" style="margin-top:16px;"><label>一句话简介 <em>*</em></label>' +
      '<textarea name="summary" maxlength="300" placeholder="用一两句话说明这道菜的亮点，例如：先煎后炖，汤汁浓稠酸甜"></textarea></div>' +
      '<div class="field" style="margin-top:16px;"><label>标签</label>' +
      '<input name="tags" maxlength="80" placeholder="用空格或逗号分隔，例如：下饭 快手 一锅出" />' +
      '<span class="hint">最多 6 个标签，会展示在菜谱详情页</span></div></div>' +

      '<div class="form-section"><h3>🎨 封面</h3>' +
      '<div class="cover-picker">' +
      '<div class="cover-preview" id="cover-preview" style="background: linear-gradient(135deg, #ffb347, #ff4e50);">🍲</div>' +
      '<div><div class="emoji-grid">' +
      EMOJI_OPTIONS.map(function (emoji, index) {
        return '<button type="button" data-action="pick-emoji" data-value="' + emoji + '" class="' + (index === 0 ? 'active' : '') + '">' + emoji + '</button>';
      }).join('') +
      '</div><div class="gradient-grid" style="margin-top:10px;">' +
      GRADIENTS.map(function (gradient, index) {
        return '<button type="button" data-action="pick-gradient" data-from="' + gradient[0] + '" data-to="' + gradient[1] +
          '" class="' + (index === 0 ? 'active' : '') + '" style="background: linear-gradient(135deg, ' + gradient[0] + ', ' + gradient[1] + ');" aria-label="封面配色"></button>';
      }).join('') +
      '</div></div></div></div>' +

      '<div class="form-section"><h3>🧺 食材清单</h3>' +
      '<div class="row-list" id="ingredient-rows">' + ingredientRow() + ingredientRow() + '</div>' +
      '<button type="button" class="add-row" data-action="add-ingredient">+ 添加食材</button></div>' +

      '<div class="form-section"><h3>👩‍🍳 烹饪步骤</h3>' +
      '<div class="row-list" id="step-rows">' + stepRow(1) + stepRow(2) + '</div>' +
      '<button type="button" class="add-row" data-action="add-step">+ 添加步骤</button></div>' +

      '<div class="form-actions">' +
      '<a class="btn btn-ghost" href="#/recipes">取消</a>' +
      '<button class="btn btn-primary" type="submit">发布菜谱</button>' +
      '</div></form>';
  }

  /* ---------------------------- 登录弹窗 ---------------------------- */

  function openAuthModal(mode) {
    const current = mode === 'register' ? 'register' : 'login';
    modalRoot.innerHTML =
      '<div class="modal-backdrop" data-action="close-modal">' +
      '<div class="modal-card" role="dialog" aria-modal="true">' +
      '<button class="modal-close" data-action="close-modal" aria-label="关闭">×</button>' +
      '<h2>' + (current === 'login' ? '欢迎回来' : '加入小肥美食') + '</h2>' +
      '<p class="modal-sub">' + (current === 'login' ? '登录后即可点餐、发布菜谱与管理店铺' : '选择身份注册，用户端点餐，商户端开店') + '</p>' +
      '<div class="auth-tabs">' +
      '<button data-action="switch-auth" data-mode="login" class="' + (current === 'login' ? 'active' : '') + '">登录</button>' +
      '<button data-action="switch-auth" data-mode="register" class="' + (current === 'register' ? 'active' : '') + '">注册</button>' +
      '</div>' +
      '<form data-action="auth-submit" data-mode="' + current + '" data-role="user">' +
      (current === 'register'
        ? '<div class="auth-role-tabs">' +
          '<button type="button" class="active" data-action="auth-role" data-role="user">🧑 用户端</button>' +
          '<button type="button" data-action="auth-role" data-role="merchant">🏪 商户端</button>' +
          '</div>'
        : '') +
      '<div class="field"><label>账号</label><input name="username" autocomplete="username" maxlength="20" placeholder="字母、数字或下划线" /></div>' +
      (current === 'register'
        ? '<div class="field auth-nickname-field"><label>昵称</label><input name="nickname" maxlength="16" placeholder="想让大家怎么称呼你" /></div>' +
          '<div class="auth-merchant-fields" hidden>' +
          '<div class="field"><label>店铺名称 <em>*</em></label><input name="shopName" maxlength="20" placeholder="例如：小满私房菜" /></div>' +
          '<div class="field"><label>店铺分类</label><select name="category">' +
          ['家常菜', '川湘菜', '快餐', '甜品饮品', '烧烤夜宵', '轻食', '早餐', '海鲜']
            .map(function (name) {
              return '<option>' + name + '</option>';
            })
            .join('') +
          '</select></div></div>'
        : '') +
      '<div class="field"><label>密码</label><input name="password" type="password" autocomplete="current-password" maxlength="64" placeholder="至少 6 位" /></div>' +
      '<button class="btn btn-primary" type="submit">' + (current === 'login' ? '登录' : '注册并登录') + '</button>' +
      '</form>' +
      '<p class="modal-note">演示账号：用户 linxiaoman / 123456　商户 xiaoman_shop / 123456</p>' +
      '</div></div>';
    const input = modalRoot.querySelector('input[name="username"]');
    if (input) input.focus();
  }

  function closeModal() {
    modalRoot.innerHTML = '';
  }

  /* ---------------------------- 路由渲染 ---------------------------- */

  function renderError(message) {
    app.innerHTML =
      '<div class="error-box"><h3>出了点小状况</h3><p>' + esc(message || '页面加载失败，请稍后再试') + '</p>' +
      '<button class="btn btn-primary" data-action="retry">重新加载</button></div>';
  }

  async function render() {
    const route = parseHash();
    updateNav(route);
    if (window.Takeout && window.Takeout.cleanup) window.Takeout.cleanup();

    if (!state.ready) {
      await bootstrap();
      updateNav(route);
    }

    try {
      if (route.path === '/' || route.path === '/home') {
        await viewHome();
      } else if (route.path === '/recipes') {
        await viewExplore(route.query);
      } else if (route.seg[0] === 'recipe' && route.seg[1]) {
        await viewDetail(route.seg[1]);
      } else if (route.path === '/rank') {
        await viewRank(route.query);
      } else if (route.path === '/publish') {
        viewPublish();
      } else if (route.path === '/me') {
        await viewMe(route.query);
      } else if (route.seg[0] === 'user' && route.seg[1]) {
        await viewUser(route.seg[1]);
      } else if (route.path === '/takeout') {
        await window.Takeout.renderHome(route.query);
      } else if (route.seg[0] === 'merchant' && route.seg[1]) {
        await window.Takeout.renderMerchant(route.seg[1], route.query);
      } else if (route.path === '/checkout') {
        await window.Takeout.renderCheckout(route.query);
      } else if (route.seg[0] === 'pay' && route.seg[1]) {
        await window.Takeout.renderPay(route.seg[1]);
      } else if (route.path === '/orders') {
        await window.Takeout.renderOrders(route.query);
      } else if (route.seg[0] === 'order' && route.seg[1]) {
        await window.Takeout.renderOrderDetail(route.seg[1]);
      } else if (route.path === '/addresses') {
        await window.Takeout.renderAddresses(route.query);
      } else if (route.path === '/merchant-console') {
        await window.Takeout.renderMerchantConsole(route.query);
      } else {
        app.innerHTML = emptyBox('🧭', '页面走丢了', '这个地址没有对应的内容', '<a class="btn btn-primary" href="#/home">回到首页</a>');
      }
    } catch (err) {
      if (err && err.status === 401) {
        state.user = null;
        window.Api.setToken('');
        renderHeader();
        openAuthModal('login');
      }
      renderError(err && err.message ? err.message : '页面加载失败');
    }

    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  async function bootstrap() {
    try {
      await Promise.all([loadMe(), window.Api.get('/api/categories').then(function (data) {
        state.categories = data.items;
      })]);
    } catch (err) {
      /* 分类接口失败时使用内置分类兜底 */
      state.categories = FALLBACK_CATEGORIES.map(function (name) {
        return { name: name, emoji: '🍽️', count: 0 };
      });
    }
    state.ready = true;
    renderHeader();
  }

  /* ---------------------------- 交互逻辑 ---------------------------- */

  async function toggleLike(button) {
    if (!ensureLogin()) return;
    const id = button.getAttribute('data-id');
    button.classList.add('is-busy');
    try {
      const result = await window.Api.post('/api/recipes/' + id + '/like');
      button.classList.toggle('active', result.liked);
      const icon = button.querySelector('.icon');
      if (icon) icon.textContent = result.liked ? '❤️' : '🤍';
      const count = button.querySelector('[data-count]');
      if (count) count.textContent = fmtCount(result.likes);
      toast(result.liked ? '已点赞，厨师会看到的' : '已取消点赞');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.classList.remove('is-busy');
    }
  }

  async function toggleFavorite(button) {
    if (!ensureLogin()) return;
    const id = button.getAttribute('data-id');
    button.classList.add('is-busy');
    try {
      const result = await window.Api.post('/api/recipes/' + id + '/favorite');
      button.classList.toggle('active', result.favorited);
      const icon = button.querySelector('.icon');
      if (icon) icon.textContent = result.favorited ? '⭐' : '☆';
      const count = button.querySelector('[data-count]');
      if (count) count.textContent = result.favorites;
      toast(result.favorited ? '已加入收藏夹' : '已取消收藏');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.classList.remove('is-busy');
    }
  }

  async function toggleCommentLike(button) {
    if (!ensureLogin()) return;
    const id = button.getAttribute('data-id');
    try {
      const result = await window.Api.post('/api/comments/' + id + '/like');
      button.classList.toggle('active', result.liked);
      const count = button.querySelector('[data-count]');
      if (count) count.textContent = result.likes;
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function deleteComment(button) {
    if (!window.confirm('确定要删除这条评论吗？')) return;
    try {
      await window.Api.del('/api/comments/' + button.getAttribute('data-id'));
      const item = button.closest('.comment-item');
      if (item) item.remove();
      toast('评论已删除');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function deleteRecipe(button) {
    if (!window.confirm('删除后无法恢复，确定要删除这道菜谱吗？')) return;
    try {
      await window.Api.del('/api/recipes/' + button.getAttribute('data-id'));
      toast('菜谱已删除');
      go('#/me');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function sharePage() {
    const url = window.location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(function () {
          toast('链接已复制，去分享吧');
        })
        .catch(function () {
          toast('复制失败，请手动复制地址栏链接', 'error');
        });
    } else {
      toast('请手动复制地址栏链接');
    }
  }

  function updateCoverPreview(form) {
    const preview = app.querySelector('#cover-preview');
    if (!preview) return;
    preview.textContent = form.getAttribute('data-emoji') || '🍲';
    preview.style.background =
      'linear-gradient(135deg, ' + (form.getAttribute('data-from') || '#ffb347') + ', ' + (form.getAttribute('data-to') || '#ff4e50') + ')';
  }

  async function submitPublish(form, submitButton) {
    const formData = new FormData(form);
    const ingredients = Array.prototype.map
      .call(form.querySelectorAll('#ingredient-rows .ing-row'), function (row) {
        return {
          name: (row.querySelector('[data-role="ing-name"]') || {}).value || '',
          amount: (row.querySelector('[data-role="ing-amount"]') || {}).value || '',
        };
      })
      .filter(function (item) {
        return item.name.trim();
      });
    const steps = Array.prototype.map
      .call(form.querySelectorAll('#step-rows [data-role="step-text"]'), function (textarea) {
        return textarea.value.trim();
      })
      .filter(Boolean);

    const payload = {
      title: String(formData.get('title') || '').trim(),
      summary: String(formData.get('summary') || '').trim(),
      category: String(formData.get('category') || '').trim(),
      difficulty: String(formData.get('difficulty') || '简单'),
      timeMinutes: Number(formData.get('timeMinutes')) || 30,
      servings: String(formData.get('servings') || '2 人份').trim(),
      calories: Number(formData.get('calories')) || 0,
      tags: String(formData.get('tags') || ''),
      cover: {
        emoji: form.getAttribute('data-emoji') || '🍲',
        from: form.getAttribute('data-from') || '#ffb347',
        to: form.getAttribute('data-to') || '#ff4e50',
      },
      ingredients: ingredients,
      steps: steps,
    };

    if (payload.title.length < 2) return toast('菜谱名称至少 2 个字', 'error');
    if (payload.summary.length < 5) return toast('简介至少写 5 个字', 'error');
    if (!payload.ingredients.length) return toast('至少填写一种食材', 'error');
    if (!payload.steps.length) return toast('至少填写一个步骤', 'error');

    submitButton.disabled = true;
    submitButton.textContent = '正在发布…';
    try {
      const created = await window.Api.post('/api/recipes', payload);
      toast('发布成功，开始你的第一道菜吧');
      go('#/recipe/' + created.id);
    } catch (err) {
      toast(err.message, 'error');
      submitButton.disabled = false;
      submitButton.textContent = '发布菜谱';
    }
  }

  async function submitAuth(form) {
    const mode = form.getAttribute('data-mode') || 'login';
    const role = form.getAttribute('data-role') === 'merchant' ? 'merchant' : 'user';
    const formData = new FormData(form);
    const username = String(formData.get('username') || '').trim();
    const password = String(formData.get('password') || '');
    const nickname = String(formData.get('nickname') || '').trim();
    const shopName = String(formData.get('shopName') || '').trim();
    const category = String(formData.get('category') || '家常菜');
    const button = form.querySelector('button[type="submit"]');

    if (!username) return toast('请填写账号', 'error');
    if (password.length < 6) return toast('密码至少 6 位', 'error');
    if (mode === 'register' && role === 'merchant' && shopName.length < 2) {
      return toast('请填写至少 2 个字的店铺名称', 'error');
    }

    button.disabled = true;
    button.textContent = '请稍候…';
    try {
      const payload = { username: username, password: password, nickname: nickname };
      if (mode === 'register' && role === 'merchant') {
        payload.role = 'merchant';
        payload.shopName = shopName;
        payload.category = category;
      }
      const result = await window.Api.post(mode === 'register' ? '/api/auth/register' : '/api/auth/login', payload);
      window.Api.setToken(result.token);
      state.user = result.user;
      closeModal();
      renderHeader();
      if (mode === 'register' && result.role === 'merchant') {
        toast('店铺创建成功，欢迎入驻商户端');
        go('#/merchant-console');
        return;
      }
      toast(mode === 'register' ? '注册成功，欢迎加入' : '欢迎回来，' + result.user.nickname);
      await render();
    } catch (err) {
      toast(err.message, 'error');
      button.disabled = false;
      button.textContent = mode === 'register' ? '注册并登录' : '登录';
    }
  }

  function bindEvents() {
    document.addEventListener('click', function (event) {
      const closeBackdrop = event.target.closest('.modal-backdrop');
      if (closeBackdrop && !event.target.closest('.modal-card')) {
        closeModal();
        return;
      }

      const target = event.target.closest('[data-action]');
      if (!target) {
        const menu = document.getElementById('user-menu');
        if (menu && !event.target.closest('.user-chip')) menu.classList.remove('open');
        return;
      }
      const action = target.getAttribute('data-action');

      if (action === 'toggle-user-menu') {
        const menu = document.getElementById('user-menu');
        if (menu) menu.classList.toggle('open');
        return;
      }
      if (action === 'logout') {
        window.Api.setToken('');
        state.user = null;
        renderHeader();
        toast('已退出登录');
        go('#/home');
        return;
      }
      if (action === 'open-auth') {
        openAuthModal(target.getAttribute('data-mode') || 'login');
        return;
      }
      if (action === 'switch-auth') {
        openAuthModal(target.getAttribute('data-mode') === 'register' ? 'register' : 'login');
        return;
      }
      if (action === 'auth-role') {
        const form = document.querySelector('form[data-action="auth-submit"]');
        if (!form) return;
        const role = target.getAttribute('data-role') === 'merchant' ? 'merchant' : 'user';
        form.setAttribute('data-role', role);
        Array.prototype.forEach.call(modalRoot.querySelectorAll('[data-action="auth-role"]'), function (button) {
          button.classList.toggle('active', button === target);
        });
        const merchantFields = form.querySelector('.auth-merchant-fields');
        const nicknameField = form.querySelector('.auth-nickname-field');
        if (merchantFields) merchantFields.hidden = role !== 'merchant';
        if (nicknameField) nicknameField.hidden = role === 'merchant';
        return;
      }
      if (action === 'close-modal') {
        closeModal();
        return;
      }
      if (action === 'like') {
        toggleLike(target);
        return;
      }
      if (action === 'favorite') {
        toggleFavorite(target);
        return;
      }
      if (action === 'like-comment') {
        toggleCommentLike(target);
        return;
      }
      if (action === 'delete-comment') {
        deleteComment(target);
        return;
      }
      if (action === 'delete-recipe') {
        deleteRecipe(target);
        return;
      }
      if (action === 'share') {
        sharePage();
        return;
      }
      if (action === 'retry') {
        render();
        return;
      }
      if (action === 'add-ingredient') {
        const container = app.querySelector('#ingredient-rows');
        if (container) container.insertAdjacentHTML('beforeend', ingredientRow());
        return;
      }
      if (action === 'add-step') {
        const container = app.querySelector('#step-rows');
        if (container) {
          container.insertAdjacentHTML('beforeend', stepRow(container.children.length + 1));
          renumberSteps();
        }
        return;
      }
      if (action === 'remove-row') {
        const row = target.closest('.ing-row') || target.closest('.step-row');
        const container = row ? row.parentNode : null;
        if (row && container && container.children.length > 1) {
          row.remove();
          renumberSteps();
        } else {
          toast('至少保留一行', 'error');
        }
        return;
      }
      if (action === 'pick-emoji') {
        const form = target.closest('form[data-action="publish-submit"]');
        if (!form) return;
        form.setAttribute('data-emoji', target.getAttribute('data-value'));
        Array.prototype.forEach.call(form.querySelectorAll('[data-action="pick-emoji"]'), function (button) {
          button.classList.toggle('active', button === target);
        });
        updateCoverPreview(form);
        return;
      }
      if (action === 'pick-gradient') {
        const form = target.closest('form[data-action="publish-submit"]');
        if (!form) return;
        form.setAttribute('data-from', target.getAttribute('data-from'));
        form.setAttribute('data-to', target.getAttribute('data-to'));
        Array.prototype.forEach.call(form.querySelectorAll('[data-action="pick-gradient"]'), function (button) {
          button.classList.toggle('active', button === target);
        });
        updateCoverPreview(form);
      }
    });

    document.addEventListener('submit', function (event) {
      const form = event.target.closest('form[data-action]');
      if (!form) return;
      const action = form.getAttribute('data-action');

      if (action === 'search' || action === 'hero-search') {
        event.preventDefault();
        const input = form.querySelector('input[name="q"]');
        const keyword = input ? input.value.trim() : '';
        go(keyword ? '#/recipes?q=' + encodeURIComponent(keyword) : '#/recipes');
        return;
      }

      if (action === 'comment-submit') {
        event.preventDefault();
        if (!ensureLogin()) return;
        const textarea = form.querySelector('textarea[name="content"]');
        const content = textarea ? textarea.value.trim() : '';
        if (!content) {
          toast('先写点什么吧', 'error');
          return;
        }
        const recipeId = form.getAttribute('data-id');
        const button = form.querySelector('button[type="submit"]');
        if (button) button.disabled = true;
        window.Api
          .post('/api/recipes/' + recipeId + '/comments', { content: content })
          .then(function () {
            toast('评论发布成功');
            return render();
          })
          .catch(function (err) {
            toast(err.message, 'error');
            if (button) button.disabled = false;
          });
        return;
      }

      if (action === 'publish-submit') {
        event.preventDefault();
        submitPublish(form, form.querySelector('button[type="submit"]'));
        return;
      }

      if (action === 'auth-submit') {
        event.preventDefault();
        submitAuth(form);
      }
    });

    window.addEventListener('hashchange', render);
  }

  async function init() {
    renderHeader();
    bindEvents();
    await bootstrap();
    await render();
  }

  window.XFWM = {
    state: state,
    esc: esc,
    fmtCount: fmtCount,
    relTime: relTime,
    coverStyle: coverStyle,
    toast: toast,
    go: go,
    loadingBlock: loadingBlock,
    emptyBox: emptyBox,
    ensureLogin: ensureLogin,
    openAuthModal: openAuthModal,
    renderHeader: renderHeader,
    parseHash: parseHash,
  };

  init();
})();
