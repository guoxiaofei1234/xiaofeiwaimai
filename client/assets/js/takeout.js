'use strict';

/**
 * 小肥外卖 —— 点餐、定位、支付与模拟配送模块。
 * 依赖 app.js 暴露的 window.XFWM 工具集（esc / toast / go 等）。
 */
(function () {
  const DEFAULT_LOCATION = { lat: 30.2741, lng: 120.1551, source: 'default', label: '杭州 · 西湖文化广场' };
  const CART_KEY = 'xfwm_cart';
  const LOCATION_KEY = 'xfwm_location';

  const state = {
    location: null,
    cart: null,
    menu: null,
    selectedAddressId: 0,
    addresses: [],
    balance: 0,
    pollTimer: null,
    editingAddress: null,
    payingOrder: null,
    activeOrder: null,
    pois: [],
    consoleData: null,
  };

  const ORDER_FLOW = [
    { status: 'created', label: '提交订单' },
    { status: 'paid', label: '支付成功' },
    { status: 'accepted', label: '商家接单' },
    { status: 'preparing', label: '商家备餐' },
    { status: 'delivering', label: '骑手配送' },
    { status: 'delivered', label: '订单送达' },
  ];

  function X() {
    return window.XFWM;
  }

  function h(value) {
    return X().esc(value);
  }

  function app() {
    return document.getElementById('app');
  }

  function api() {
    return window.Api;
  }

  function money(value) {
    const num = Math.round((Number(value) || 0) * 100) / 100;
    if (Number.isInteger(num)) return '¥' + num;
    return '¥' + num.toFixed(2).replace(/0$/, '');
  }

  function distanceText(km) {
    const num = Number(km) || 0;
    if (num < 1) return Math.round(num * 1000) + 'm';
    return num.toFixed(1) + 'km';
  }

  function gradient(cover) {
    return X().coverStyle(cover);
  }

  function timeText(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return (
      String(date.getHours()).padStart(2, '0') +
      ':' +
      String(date.getMinutes()).padStart(2, '0') +
      ':' +
      String(date.getSeconds()).padStart(2, '0')
    );
  }

  function etaText(seconds) {
    if (seconds === null || seconds === undefined) return '';
    const total = Math.max(0, Math.round(seconds));
    const minutes = Math.floor(total / 60);
    const rest = total % 60;
    if (minutes <= 0) return rest + ' 秒';
    return minutes + ' 分 ' + rest + ' 秒';
  }

  /* ---------------------------- 定位与购物车 ---------------------------- */

  function loadLocation() {
    try {
      const raw = window.localStorage.getItem(LOCATION_KEY);
      if (raw) state.location = JSON.parse(raw);
    } catch (err) {
      state.location = null;
    }
    if (!state.location || !state.location.lat) state.location = Object.assign({}, DEFAULT_LOCATION);
  }

  function saveLocation(location) {
    state.location = location;
    try {
      window.localStorage.setItem(LOCATION_KEY, JSON.stringify(location));
    } catch (err) {
      /* 忽略存储失败 */
    }
  }

  function requestGeoLocation() {
    return new Promise(function (resolve) {
      if (!window.navigator.geolocation) {
        resolve({ ok: false, message: '当前浏览器不支持定位' });
        return;
      }
      window.navigator.geolocation.getCurrentPosition(
        function (position) {
          const location = {
            lat: Number(position.coords.latitude.toFixed(6)),
            lng: Number(position.coords.longitude.toFixed(6)),
            source: 'geo',
            label: '当前位置（已定位）',
          };
          saveLocation(location);
          resolve({ ok: true, location: location });
        },
        function () {
          resolve({ ok: false, message: '定位失败，已使用默认位置' });
        },
        { timeout: 8000, maximumAge: 60000 }
      );
    });
  }

  function loadCart() {
    try {
      const raw = window.sessionStorage.getItem(CART_KEY);
      if (raw) state.cart = JSON.parse(raw);
    } catch (err) {
      state.cart = null;
    }
  }

  function saveCart() {
    try {
      if (state.cart && Object.keys(state.cart.items || {}).length) {
        window.sessionStorage.setItem(CART_KEY, JSON.stringify(state.cart));
      } else {
        window.sessionStorage.removeItem(CART_KEY);
      }
    } catch (err) {
      /* 忽略存储失败 */
    }
  }

  function ensureCart(merchant) {
    if (!state.cart || state.cart.merchantId !== merchant.id) {
      state.cart = { merchantId: merchant.id, merchantName: merchant.name, items: {}, dishes: {} };
    }
    return state.cart;
  }

  function cartEntries() {
    const cart = state.cart;
    if (!cart) return [];
    return Object.keys(cart.items)
      .map(function (key) {
        return Object.assign({}, cart.dishes[key], { qty: cart.items[key] });
      })
      .filter(function (item) {
        return item.qty > 0;
      });
  }

  function cartCount() {
    return cartEntries().reduce(function (sum, item) {
      return sum + item.qty;
    }, 0);
  }

  function cartPreview(merchant) {
    const entries = cartEntries();
    const itemsTotal = entries.reduce(function (sum, item) {
      return sum + item.price * item.qty;
    }, 0);
    const packingFee = merchant ? merchant.packingFee || 0 : 0;
    const deliveryFee = merchant ? merchant.deliveryFee || 0 : 0;
    let discount = 0;
    let promotionText = '';
    if (merchant && Array.isArray(merchant.promotions)) {
      const matched = merchant.promotions
        .filter(function (promotion) {
          return itemsTotal >= promotion.threshold;
        })
        .sort(function (a, b) {
          return b.reduce - a.reduce;
        })[0];
      if (matched) {
        discount = matched.reduce;
        promotionText = '满 ' + matched.threshold + ' 减 ' + matched.reduce;
      }
    }
    const total = Math.max(0, itemsTotal + packingFee + deliveryFee - discount);
    return {
      entries: entries,
      count: cartCount(),
      itemsTotal: itemsTotal,
      packingFee: packingFee,
      deliveryFee: deliveryFee,
      discount: discount,
      promotionText: promotionText,
      total: Math.round(total * 100) / 100,
    };
  }

  function changeQty(dish, delta) {
    const cart = ensureCart({ id: dish.merchantId, name: dish.merchantName || '' });
    const current = cart.items[dish.id] || 0;
    const next = Math.min(20, Math.max(0, current + delta));
    if (next === 0) delete cart.items[dish.id];
    else {
      cart.items[dish.id] = next;
      cart.dishes[dish.id] = { id: dish.id, name: dish.name, price: dish.price, emoji: dish.emoji };
    }
    saveCart();
    return next;
  }

  /* ---------------------------- 通用小组件 ---------------------------- */

  function statusClass(status) {
    if (status === 'delivered') return 'is-done';
    if (status === 'cancelled') return 'is-cancelled';
    if (status === 'pending_payment') return 'is-waiting';
    return 'is-moving';
  }

  function loginWall(title) {
    return X().emptyBox(
      '🔐',
      title || '登录后才能点外卖',
      '登录后即可使用收货地址、在线支付和配送跟踪',
      '<button class="btn btn-primary" data-action="open-auth" data-mode="login">登录 / 注册</button>'
    );
  }

  function locationBar() {
    const label = state.location.source === 'geo' ? '当前位置' : state.location.label || DEFAULT_LOCATION.label;
    return (
      '<div class="tk-topbar">' +
      '<button class="tk-loc" data-tk="geo" title="重新定位">' +
      '<span class="tk-loc-icon">📍</span><span class="tk-loc-text">' + h(label) + '</span>' +
      '<span class="tk-loc-action">定位</span></button>' +
      '<form class="tk-search" data-tk-form="search">' +
      '<input name="q" placeholder="搜商家或菜品，例如：牛肉面" />' +
      '<button type="submit">搜索</button></form>' +
      '<a class="tk-orders-link" href="#/orders">🧾 我的订单</a>' +
      '</div>'
    );
  }

  /* ---------------------------- 外卖首页 ---------------------------- */

  async function renderHome(query) {
    if (!state.location) loadLocation();
    const sort = query.sort || 'recommend';
    const category = query.category || '';
    const keyword = query.q || '';

    app().innerHTML = X().loadingBlock('正在寻找附近的好味道…');

    const params = new URLSearchParams();
    params.set('sort', sort);
    params.set('lat', state.location.lat);
    params.set('lng', state.location.lng);
    if (category) params.set('category', category);
    if (keyword) params.set('q', keyword);

    const requests = [api().get('/api/merchants?' + params.toString())];
    requests.push(api().hasToken() ? api().get('/api/orders?status=active') : Promise.resolve({ items: [] }));
    const results = await Promise.all(requests);
    const data = results[0];
    const activeOrders = results[1].items || [];

    const categories = ['全部'].concat(data.categories || []);
    const chips = categories
      .map(function (name) {
        const active = (category || '全部') === name;
        const href = '#/takeout?' + buildQuery({ sort: sort, category: name === '全部' ? '' : name, q: keyword });
        return (
          '<a class="chip ' + (active ? 'active' : '') + '" href="' + href + '">' +
          (name === '全部' ? '🍽️' : '🔥') + ' ' + h(name) + '</a>'
        );
      })
      .join('');

    const sortTabs = [
      { key: 'recommend', label: '综合排序' },
      { key: 'distance', label: '距离最近' },
      { key: 'rating', label: '评分最高' },
      { key: 'sales', label: '销量最高' },
    ]
      .map(function (tab) {
        return (
          '<button class="' + (sort === tab.key ? 'active' : '') + '" data-tk="sort" data-sort="' + tab.key + '">' +
          tab.label + '</button>'
        );
      })
      .join('');

    const activeBanner = activeOrders.length
      ? '<a class="tk-active-order" href="#/order/' + activeOrders[0].id + '">' +
        '<span class="tk-active-emoji">🛵</span>' +
        '<div><strong>' + h(activeOrders[0].merchantName) + ' · ' + h(activeOrders[0].statusText) + '</strong>' +
        '<span>订单 ' + h(activeOrders[0].orderNo) + ' · 点击查看配送进度</span></div>' +
        '<span class="tk-active-arrow">›</span></a>'
      : '';

    const cards = data.items.length
      ? data.items.map(merchantCard).join('')
      : X().emptyBox('🏪', '没有找到匹配的商家', '换个关键词或分类试试', '<a class="btn btn-primary" href="#/takeout">查看全部商家</a>');

    app().innerHTML =
      locationBar() +
      '<section class="tk-hero">' +
      '<div><span class="tk-hero-tag">🛵 平均 30 分钟送达</span>' +
      '<h1>饿了就点，热菜到家</h1>' +
      '<p>附近 ' + data.total + ' 家商家正在营业，支持在线支付与实时配送跟踪。</p></div>' +
      '<div class="tk-hero-emoji">🍱</div>' +
      '</section>' +
      activeBanner +
      '<div class="chip-row tk-chips">' + chips + '</div>' +
      '<div class="toolbar"><div class="sort-group">' + sortTabs + '</div>' +
      '<span class="result-count">按距离与评分综合排序 · 共 ' + data.total + ' 家</span></div>' +
      '<div class="tk-merchant-list">' + cards + '</div>';

    state.menu = null;
  }

  function buildQuery(parts) {
    const params = new URLSearchParams();
    Object.keys(parts).forEach(function (key) {
      if (parts[key]) params.set(key, parts[key]);
    });
    const str = params.toString();
    return str ? '?' + str : '';
  }

  function merchantCard(merchant) {
    const promos = (merchant.promotions || [])
      .map(function (promotion) {
        return '<span class="tk-promo">满' + promotion.threshold + '减' + promotion.reduce + '</span>';
      })
      .join('');
    const signature = (merchant.signatureDishes || [])
      .map(function (dish) {
        return dish.name;
      })
      .join(' / ');
    return (
      '<a class="tk-merchant" href="#/merchant/' + merchant.id + '">' +
      '<span class="tk-merchant-logo" style="' + gradient(merchant.cover) + '">' + h(merchant.emoji) + '</span>' +
      '<div class="tk-merchant-main">' +
      '<div class="tk-merchant-head"><h3>' + h(merchant.name) + '</h3>' +
      '<span class="tk-rating">★ ' + merchant.rating.toFixed(1) + '</span></div>' +
      '<p class="tk-merchant-meta">月售 ' + merchant.monthlySales + ' · 距您 ' + distanceText(merchant.distance) +
      ' · 约 ' + merchant.etaMinutes + ' 分钟 · 配送 ' + money(merchant.deliveryFee) + '</p>' +
      '<div class="tk-merchant-promos"><span class="tk-min">起送 ' + money(merchant.minOrder) + '</span>' + promos + '</div>' +
      (signature ? '<p class="tk-signature">招牌：' + h(signature) + '</p>' : '') +
      '</div>' +
      '<span class="tk-merchant-arrow">›</span>' +
      '</a>'
    );
  }

  /* ---------------------------- 商家点餐 ---------------------------- */

  async function renderMerchant(id, query) {
    if (!state.location) loadLocation();
    app().innerHTML = X().loadingBlock('正在加载菜单…');

    const params = new URLSearchParams({ lat: state.location.lat, lng: state.location.lng });
    const data = await api().get('/api/merchants/' + encodeURIComponent(id) + '?' + params.toString());
    state.menu = data;
    if (state.cart && state.cart.merchantId !== data.merchant.id) {
      state.cart = null;
      saveCart();
    }
    ensureCart(data.merchant);
    state.addresses = data.myAddresses || [];

    const merchant = data.merchant;
    const groupsHtml = data.groups
      .map(function (group) {
        const rows = group.dishes
          .map(function (dish) {
            const qty = (state.cart.items[dish.id] || 0);
            return (
              '<div class="tk-dish">' +
              '<span class="tk-dish-emoji" style="' + gradient({ from: '#fff3e9', to: '#ffe3d0' }) + '">' + h(dish.emoji) + '</span>' +
              '<div class="tk-dish-info"><h4>' + h(dish.name) +
              (dish.signature ? ' <em>招牌</em>' : '') + '</h4>' +
              '<p>' + h(dish.desc) + '</p>' +
              '<span class="tk-dish-sales">月售 ' + dish.monthlySales + '</span></div>' +
              '<div class="tk-dish-right"><span class="tk-dish-price">' + money(dish.price) + '</span>' +
              '<div class="tk-qty" data-dish="' + dish.id + '">' + qtyControl(dish.id, qty) + '</div></div>' +
              '</div>'
            );
          })
          .join('');
        return '<section class="tk-menu-group"><h3>' + h(group.name) + '</h3>' + rows + '</section>';
      })
      .join('');

    app().innerHTML =
      '<div class="tk-merchant-hero" style="' + gradient(merchant.cover) + '">' +
      '<a class="tk-back" href="#/takeout">‹ 返回</a>' +
      '<div class="tk-merchant-hero-main">' +
      '<span class="tk-merchant-hero-emoji">' + h(merchant.emoji) + '</span>' +
      '<div><h1>' + h(merchant.name) + '</h1>' +
      '<p>★ ' + merchant.rating.toFixed(1) + ' · 月售 ' + merchant.monthlySales + ' · ' + h(merchant.category) + '</p>' +
      '<p class="tk-hero-meta">距您 ' + distanceText(merchant.distance) + ' · 约 ' + merchant.etaMinutes +
      ' 分钟 · 起送 ' + money(merchant.minOrder) + ' · 配送 ' + money(merchant.deliveryFee) + '</p></div>' +
      '</div></div>' +
      '<div class="tk-notice">📢 ' + h(merchant.notice || '欢迎光临，现点现做。') + '</div>' +
      '<div class="tk-menu">' + groupsHtml + '</div>' +
      cartBarHtml(merchant) +
      '<div class="cart-panel" id="tk-cart-panel" hidden></div>';

    refreshCartBar();
  }

  function qtyControl(dishId, qty) {
    if (!qty) {
      return '<button class="tk-qty-btn tk-qty-plus" data-tk="inc" data-id="' + dishId + '" aria-label="加入购物车">+</button>';
    }
    return (
      '<button class="tk-qty-btn tk-qty-minus" data-tk="dec" data-id="' + dishId + '" aria-label="减少">−</button>' +
      '<span class="tk-qty-num">' + qty + '</span>' +
      '<button class="tk-qty-btn tk-qty-plus" data-tk="inc" data-id="' + dishId + '" aria-label="增加">+</button>'
    );
  }

  function cartBarHtml(merchant) {
    return (
      '<div class="tk-cartbar" id="tk-cartbar">' +
      '<button class="tk-cart-trigger" data-tk="toggle-cart">🛒<span class="tk-cart-badge" id="tk-cart-badge">0</span></button>' +
      '<div class="tk-cart-summary" id="tk-cart-summary"></div>' +
      '<button class="btn btn-primary tk-cart-checkout" id="tk-cart-checkout" data-tk="checkout">去结算</button>' +
      '</div>'
    );
  }

  function refreshCartBar() {
    if (!state.menu) return;
    const merchant = state.menu.merchant;
    const preview = cartPreview(merchant);
    const badge = document.getElementById('tk-cart-badge');
    const summary = document.getElementById('tk-cart-summary');
    const checkout = document.getElementById('tk-cart-checkout');
    const bar = document.getElementById('tk-cartbar');
    if (!badge || !summary || !checkout) return;

    badge.textContent = String(preview.count);
    badge.classList.toggle('is-empty', preview.count === 0);
    if (preview.count === 0) {
      summary.innerHTML = '<span class="tk-cart-empty">购物车是空的</span>';
    } else {
      const diff = merchant.minOrder - preview.itemsTotal;
      summary.innerHTML =
        '<strong>' + money(preview.itemsTotal) + '</strong>' +
        '<span>另需配送费 ' + money(preview.deliveryFee) + '</span>' +
        (diff > 0 ? '<span class="tk-cart-tip">还差 ' + money(diff) + ' 起送</span>' : '<span class="tk-cart-tip is-ok">已满足起送价</span>');
    }
    checkout.disabled = preview.count === 0 || preview.itemsTotal < merchant.minOrder;
    if (bar) bar.classList.toggle('has-items', preview.count > 0);

    const panel = document.getElementById('tk-cart-panel');
    if (panel && !panel.hidden) panel.innerHTML = cartPanelHtml();
  }

  function cartPanelHtml() {
    const preview = cartPreview(state.menu ? state.menu.merchant : null);
    if (!preview.entries.length) return '<p class="tk-cart-panel-empty">还没有选购的菜品</p>';
    return (
      '<div class="tk-cart-panel-head"><strong>已选 ' + preview.count + ' 件</strong>' +
      '<button data-tk="clear" class="tk-link-btn">清空</button></div>' +
      '<ul class="tk-cart-items">' +
      preview.entries
        .map(function (item) {
          return (
            '<li><span class="tk-cart-item-emoji">' + h(item.emoji) + '</span>' +
            '<div class="tk-cart-item-info"><strong>' + h(item.name) + '</strong>' +
            '<span>' + money(item.price) + ' × ' + item.qty + '</span></div>' +
            '<span class="tk-cart-item-sub">' + money(item.price * item.qty) + '</span>' +
            '<div class="tk-qty">' + qtyControl(item.id, item.qty) + '</div></li>'
          );
        })
        .join('') +
      '</ul>' +
      '<div class="tk-cart-panel-foot"><span>小计 ' + money(preview.itemsTotal) + '</span>' +
      '<span>配送费 ' + money(preview.deliveryFee) + '</span>' +
      (preview.discount ? '<span class="tk-discount">已减 ' + money(preview.discount) + '</span>' : '') +
      '</div>'
    );
  }

  function updateDishControls(dishId) {
    const qty = state.cart ? state.cart.items[dishId] || 0 : 0;
    const holder = document.querySelector('.tk-qty[data-dish="' + dishId + '"]');
    if (holder) holder.innerHTML = qtyControl(dishId, qty);
    const panel = document.getElementById('tk-cart-panel');
    if (panel && !panel.hidden) panel.innerHTML = cartPanelHtml();
    refreshCartBar();
  }

  /* ---------------------------- 收银台 ---------------------------- */

  async function renderCheckout(query) {
    if (!api().hasToken()) {
      app().innerHTML = loginWall('登录后才能提交外卖订单');
      return;
    }
    if (!state.cart || !Object.keys(state.cart.items).length) {
      app().innerHTML = X().emptyBox('🛒', '购物车是空的', '先去挑几家喜欢的店吧', '<a class="btn btn-primary" href="#/takeout">去点外卖</a>');
      return;
    }

    app().innerHTML = X().loadingBlock('正在确认订单…');
    const results = await Promise.all([
      api().get('/api/merchants/' + state.cart.merchantId),
      api().get('/api/addresses'),
      api().get('/api/me'),
    ]);
    const merchant = results[0].merchant;
    state.addresses = results[1].items;
    state.balance = results[2].balance || 0;
    state.menu = { merchant: merchant, dishes: results[0].dishes };

    let selected = null;
    if (query.addressId) {
      selected = state.addresses.find(function (address) {
        return String(address.id) === String(query.addressId);
      });
    }
    if (!selected) {
      selected = state.addresses.find(function (address) {
        return address.isDefault;
      }) || state.addresses[0] || null;
    }
    state.selectedAddressId = selected ? selected.id : 0;

    const preview = cartPreview(merchant);
    const addressHtml = selected
      ? '<div class="tk-addr-selected"><span class="tk-addr-pin">📍</span>' +
        '<div><strong>' + h(selected.name) + ' ' + h(selected.phone) + '</strong>' +
        '<p>' + h(selected.region) + ' ' + h(selected.detail) + '</p></div>' +
        '<a class="tk-link-btn" href="#/addresses?from=checkout">更换</a></div>'
      : '<div class="tk-addr-empty"><p>还没有收货地址</p>' +
        '<a class="btn btn-primary btn-sm" href="#/addresses?from=checkout">添加收货地址</a></div>';

    const itemsHtml = preview.entries
      .map(function (item) {
        return (
          '<li><span>' + h(item.emoji) + ' ' + h(item.name) + '</span>' +
          '<span>×' + item.qty + '</span><span>' + money(item.price * item.qty) + '</span></li>'
        );
      })
      .join('');

    app().innerHTML =
      '<div class="page-head"><h1>确认订单</h1><p>' + h(merchant.name) + ' · 配送约 ' + (merchant.etaMinutes || 30) + ' 分钟</p></div>' +
      '<form class="tk-checkout" data-tk-form="order" data-merchant="' + merchant.id + '">' +
      '<div class="tk-panel"><h3 class="tk-panel-title">收货地址</h3>' + addressHtml +
      '<input type="hidden" name="addressId" value="' + (selected ? selected.id : '') + '" /></div>' +
      '<div class="tk-panel"><h3 class="tk-panel-title">商品清单</h3>' +
      '<ul class="tk-checkout-items">' + itemsHtml + '</ul>' +
      '<div class="field" style="margin-top:14px;"><label>订单备注</label>' +
      '<input name="remark" maxlength="100" placeholder="口味、忌口等，例如：少辣，不要葱" /></div></div>' +

      '<div class="tk-panel"><h3 class="tk-panel-title">费用明细</h3>' +
      '<ul class="tk-fee-list">' +
      '<li><span>商品小计</span><span>' + money(preview.itemsTotal) + '</span></li>' +
      '<li><span>打包费</span><span>' + money(preview.packingFee) + '</span></li>' +
      '<li><span>配送费</span><span>' + money(preview.deliveryFee) + '</span></li>' +
      (preview.discount
        ? '<li class="tk-discount"><span>' + h(preview.promotionText) + '</span><span>-' + money(preview.discount) + '</span></li>'
        : '') +
      '<li class="tk-fee-total"><span>合计</span><span>' + money(preview.total) + '</span></li>' +
      '</ul></div>' +

      '<div class="tk-panel"><h3 class="tk-panel-title">支付方式</h3>' +
      '<div class="tk-pay-methods">' +
      payOption('wechat', '微信支付', '💚', '推荐使用，秒到账') +
      payOption('alipay', '支付宝', '💙', '支持花呗分期') +
      payOption('balance', '余额支付', '💰', '当前余额 ' + money(state.balance)) +
      '</div></div>' +

      '<div class="tk-submit-bar">' +
      '<div><span class="tk-submit-label">合计</span><strong>' + money(preview.total) + '</strong>' +
      '<span class="tk-submit-tip">含配送费与打包费</span></div>' +
      '<button class="btn btn-primary" type="submit"' + (selected ? '' : ' disabled') + '>提交订单</button>' +
      '</div></form>';
  }

  function payOption(value, label, emoji, desc) {
    return (
      '<label class="tk-pay-option"><input type="radio" name="payMethod" value="' + value + '"' +
      (value === 'wechat' ? ' checked' : '') + ' />' +
      '<span class="tk-pay-emoji">' + emoji + '</span>' +
      '<span class="tk-pay-text"><strong>' + label + '</strong><small>' + desc + '</small></span>' +
      '<span class="tk-radio-dot"></span></label>'
    );
  }

  async function submitOrder(form, button) {
    const formData = new FormData(form);
    const items = cartEntries().map(function (item) {
      return { dishId: item.id, qty: item.qty };
    });
    if (!items.length) {
      X().toast('购物车是空的', 'error');
      return;
    }
    button.disabled = true;
    button.textContent = '正在提交…';
    try {
      const order = await api().post('/api/orders', {
        merchantId: Number(form.getAttribute('data-merchant')),
        items: items,
        addressId: Number(formData.get('addressId')) || 0,
        remark: String(formData.get('remark') || ''),
        payMethod: String(formData.get('payMethod') || 'wechat'),
      });
      state.cart = null;
      saveCart();
      X().toast('订单已提交，请完成支付');
      X().go('#/pay/' + order.id);
    } catch (err) {
      X().toast(err.message, 'error');
      button.disabled = false;
      button.textContent = '提交订单';
    }
  }

  /* ---------------------------- 支付页 ---------------------------- */

  async function renderPay(id) {
    if (!api().hasToken()) {
      app().innerHTML = loginWall('登录后才能支付订单');
      return;
    }
    app().innerHTML = X().loadingBlock('正在打开收银台…');
    const results = await Promise.all([api().get('/api/orders/' + encodeURIComponent(id)), api().get('/api/me')]);
    const order = results[0];
    state.balance = results[1].balance || 0;

    if (order.status !== 'pending_payment') {
      X().go('#/order/' + order.id);
      return;
    }
    state.payingOrder = order;

    const itemsHtml = order.items
      .map(function (item) {
        return '<li><span>' + h(item.emoji) + ' ' + h(item.name) + ' ×' + item.qty + '</span><span>' + money(item.price * item.qty) + '</span></li>';
      })
      .join('');

    app().innerHTML =
      '<div class="tk-pay-page">' +
      '<div class="page-head"><h1>收银台</h1><p>请在 15 分钟内完成支付，超时订单将自动关闭</p></div>' +
      '<div class="tk-pay-card">' +
      '<p class="tk-pay-merchant">' + h(order.merchantName) + ' · ' + h(order.orderNo) + '</p>' +
      '<div class="tk-pay-amount">' + money(order.amounts.total) + '</div>' +
      '<ul class="tk-pay-items">' + itemsHtml + '</ul>' +
      '<div class="tk-pay-divider"></div>' +
      '<form data-tk-form="pay" data-id="' + order.id + '">' +
      '<div class="tk-pay-methods">' +
      payOption('wechat', '微信支付', '💚', '模拟支付，立即成功') +
      payOption('alipay', '支付宝', '💙', '模拟支付，立即成功') +
      payOption('balance', '余额支付', '💰', '可用余额 ' + money(state.balance)) +
      '</div>' +
      '<button class="btn btn-primary tk-pay-submit" type="submit">立即支付 ' + money(order.amounts.total) + '</button>' +
      '</form>' +
      '<button class="tk-cancel-link" data-tk="cancel-order" data-id="' + order.id + '">取消订单</button>' +
      '<p class="tk-pay-note">演示环境：支付为模拟流程，不会产生真实扣款</p>' +
      '</div></div>';
  }

  async function submitPay(form, button) {
    const orderId = form.getAttribute('data-id');
    const formData = new FormData(form);
    button.disabled = true;
    button.textContent = '支付中…';
    try {
      const result = await api().post('/api/orders/' + orderId + '/pay', {
        payMethod: String(formData.get('payMethod') || 'wechat'),
      });
      state.balance = result.balance;
      X().toast('支付成功，商家正在接单');
      X().go('#/order/' + orderId);
    } catch (err) {
      X().toast(err.message, 'error');
      button.disabled = false;
      button.textContent = '立即支付';
    }
  }

  /* ---------------------------- 订单列表 ---------------------------- */

  async function renderOrders(query) {
    if (!api().hasToken()) {
      app().innerHTML = loginWall('登录后查看我的订单');
      return;
    }
    const scope = query.status === 'done' ? 'done' : query.status === 'active' ? 'active' : 'all';
    app().innerHTML = X().loadingBlock('正在加载订单…');
    const data = await api().get('/api/orders?status=' + scope);

    const tabs = [
      { key: 'all', label: '全部' },
      { key: 'active', label: '进行中' },
      { key: 'done', label: '已结束' },
    ]
      .map(function (tab) {
        return (
          '<button class="' + (scope === tab.key ? 'active' : '') + '" data-tk="order-scope" data-scope="' + tab.key + '">' +
          tab.label + '</button>'
        );
      })
      .join('');

    const list = data.items.length
      ? '<div class="tk-order-list">' + data.items.map(orderCard).join('') + '</div>'
      : X().emptyBox('🧾', '还没有订单', '去附近的好店点一份热乎的饭菜吧', '<a class="btn btn-primary" href="#/takeout">去点外卖</a>');

    app().innerHTML =
      '<div class="page-head"><h1>我的订单</h1><p>共 ' + data.total + ' 笔订单，点击可查看配送进度</p></div>' +
      (X().state.user && X().state.user.role === 'merchant'
        ? '<div class="tk-merchant-hint">🏪 你当前登录的是商户账号。这里展示的是你作为顾客下的订单；' +
          '<strong>本店收到的订单</strong>请到 <a href="#/merchant-console">商户控制台</a> 查看。</div>'
        : '') +
      '<div class="tabs">' + tabs + '</div>' + list;

    if (scope === 'active' || scope === 'all') startPoll(function () {
      return refreshOrdersList(scope);
    }, 6000);
  }

  function orderCard(order) {
    const summary = order.items
      .map(function (item) {
        return h(item.name) + ' ×' + item.qty;
      })
      .join('、');
    const actions =
      order.status === 'pending_payment'
        ? '<a class="btn btn-primary btn-sm" href="#/pay/' + order.id + '">去支付</a>'
        : order.status === 'delivered'
          ? '<a class="btn btn-ghost btn-sm" href="#/merchant/' + order.merchantId + '">再来一单</a>'
          : '<a class="btn btn-ghost btn-sm" href="#/order/' + order.id + '">查看配送</a>';
    return (
      '<div class="tk-order-card">' +
      '<a class="tk-order-main" href="#/order/' + order.id + '">' +
      '<div class="tk-order-top"><span class="tk-order-merchant">' + h(order.merchant.emoji) + ' ' + h(order.merchantName) + '</span>' +
      '<span class="tk-order-status ' + statusClass(order.status) + '">' + h(order.statusText) + '</span></div>' +
      '<p class="tk-order-items">' + summary + '</p>' +
      '<div class="tk-order-bottom"><span class="tk-order-amount">' + money(order.amounts.total) + '</span>' +
      '<span>' + h(order.orderNo) + ' · ' + X().relTime(order.createdAt) + '</span></div>' +
      '</a>' +
      '<div class="tk-order-actions">' + actions + '</div>' +
      '</div>'
    );
  }

  async function refreshOrdersList(scope) {
    try {
      const data = await api().get('/api/orders?status=' + scope);
      const holder = document.querySelector('.tk-order-list');
      if (holder && data.items.length) {
        holder.innerHTML = data.items.map(orderCard).join('');
      }
    } catch (err) {
      /* 静默失败，等待下次轮询 */
    }
  }

  /* ---------------------------- 订单详情与配送跟踪 ---------------------------- */

  function pointAlong(points, t) {
    const segLengths = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      const len = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
      segLengths.push(len);
      total += len;
    }
    let target = total * Math.min(1, Math.max(0, t));
    for (let i = 0; i < segLengths.length; i += 1) {
      if (target <= segLengths[i]) {
        const ratio = segLengths[i] ? target / segLengths[i] : 0;
        return [
          points[i][0] + (points[i + 1][0] - points[i][0]) * ratio,
          points[i][1] + (points[i + 1][1] - points[i][1]) * ratio,
        ];
      }
      target -= segLengths[i];
    }
    return points[points.length - 1];
  }

  function orderProgress(order) {
    if (order.status === 'delivered') return 100;
    if (order.status === 'cancelled') return 0;
    if (order.status === 'pending_payment') return 4;
    const base = { paid: 16, accepted: 34, preparing: 58, delivering: 58 }[order.status] || 0;
    if (order.status === 'delivering' && order.riderPosition) {
      return Math.round(base + 42 * order.riderPosition.progress);
    }
    return base;
  }

  function deliveryMap(order) {
    const points = [
      [64, 178],
      [136, 92],
      [330, 58],
    ];
    const progress = (order.riderPosition && order.riderPosition.progress !== null) ? order.riderPosition.progress : order.status === 'delivered' ? 1 : 0;
    const pos = pointAlong(points, progress);
    const active = order.status === 'delivering';
    return (
      '<div class="tk-map">' +
      '<svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid meet" role="img" aria-label="模拟配送路线图">' +
      '<defs><linearGradient id="tkRoad" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#f7efe6" /><stop offset="1" stop-color="#efe2d4" /></linearGradient></defs>' +
      '<rect width="400" height="240" fill="url(#tkRoad)" rx="16" />' +
      '<g stroke="#ffffff" stroke-width="10" opacity="0.9">' +
      '<path d="M0 120 H400" /><path d="M120 0 V240" /><path d="M280 0 V240" /><path d="M0 200 H400" />' +
      '</g>' +
      '<g fill="#e6d6c6" opacity="0.85">' +
      '<rect x="20" y="20" width="70" height="52" rx="6" /><rect x="150" y="24" width="90" height="44" rx="6" />' +
      '<rect x="300" y="140" width="70" height="40" rx="6" /><rect x="24" y="140" width="60" height="36" rx="6" />' +
      '<rect x="150" y="150" width="80" height="34" rx="6" />' +
      '</g>' +
      '<path d="M64 178 L136 92 L330 58" fill="none" stroke="#ffb347" stroke-width="4" stroke-dasharray="8 7" stroke-linecap="round" />' +
      '<circle cx="64" cy="178" r="15" fill="#fff" stroke="#ff6b35" stroke-width="3" />' +
      '<text x="64" y="183" text-anchor="middle" font-size="15">🏪</text>' +
      '<text x="64" y="209" text-anchor="middle" font-size="10" fill="#8b7566">' + h(order.merchantName) + '</text>' +
      '<circle cx="330" cy="58" r="15" fill="#fff" stroke="#4f9d69" stroke-width="3" />' +
      '<text x="330" y="63" text-anchor="middle" font-size="15">🏠</text>' +
      '<text x="330" y="88" text-anchor="middle" font-size="10" fill="#8b7566">收货地址</text>' +
      '<g id="tk-rider-marker" transform="translate(' + pos[0].toFixed(1) + ',' + pos[1].toFixed(1) + ')">' +
      '<circle r="13" fill="#2b1a12" opacity="' + (active ? '0.9' : '0.35') + '" />' +
      '<text y="5" text-anchor="middle" font-size="14">🛵</text>' +
      '</g>' +
      '</svg>' +
      '<div class="tk-map-legend"><span>模拟路线示意图</span><span>🏪 商家 → 🏠 收货地址</span></div>' +
      '</div>'
    );
  }

  function timelineHtml(order) {
    const map = {};
    (order.timeline || []).forEach(function (entry) {
      map[entry.status] = entry;
    });
    const currentRank = ['created', 'paid', 'accepted', 'preparing', 'delivering', 'delivered'].indexOf(order.status);
    return (
      '<ul class="tk-timeline">' +
      ORDER_FLOW.map(function (step, index) {
        const entry = map[step.status];
        let cls = 'is-pending';
        if (entry) cls = index === currentRank ? 'is-current' : 'is-done';
        if (order.status === 'cancelled') cls = entry ? 'is-done' : 'is-pending';
        return (
          '<li class="' + cls + '"><span class="tk-dot"></span>' +
          '<div><strong>' + step.label + '</strong>' +
          '<span>' + (entry ? timeText(entry.at) : '等待中') + '</span></div></li>'
        );
      }).join('') +
      (order.status === 'cancelled'
        ? '<li class="is-cancelled"><span class="tk-dot"></span><div><strong>订单已取消</strong><span>' +
          timeText(order.cancelledAt) + '</span></div></li>'
        : '') +
      '</ul>'
    );
  }

  async function renderOrderDetail(id) {
    if (!api().hasToken()) {
      app().innerHTML = loginWall('登录后查看订单配送');
      return;
    }
    app().innerHTML = X().loadingBlock('正在获取订单状态…');
    const order = await api().get('/api/orders/' + encodeURIComponent(id));
    state.activeOrder = order;
    renderOrderDetailHtml(order);
    const active = ['paid', 'accepted', 'preparing', 'delivering'].indexOf(order.status) !== -1;
    if (active) {
      startPoll(function () {
        return pollOrderDetail(order.id);
      }, 2500);
    }
  }

  function renderOrderDetailHtml(order) {
    const cancelable = ['pending_payment', 'paid'].indexOf(order.status) !== -1;
    const canUrge = ['paid', 'accepted', 'preparing', 'delivering'].indexOf(order.status) !== -1;
    const tracking = order.riderTracking || { text: order.statusText, distanceText: '' };
    const itemsHtml = order.items
      .map(function (item) {
        return '<li><span>' + h(item.emoji) + ' ' + h(item.name) + '</span><span>×' + item.qty + '</span><span>' + money(item.price * item.qty) + '</span></li>';
      })
      .join('');
    const statusHint =
      order.status === 'delivered'
        ? '祝你用餐愉快，记得给商家一个好评'
        : order.status === 'cancelled'
          ? '订单已取消' + (order.paidAt ? '，款项已退回余额' : '')
          : order.status === 'pending_payment'
            ? '订单待支付，完成支付后商家开始接单'
            : '预计 ' + etaText(order.etaSeconds) + '后送达';

    app().innerHTML =
      '<a class="tk-back tk-back-inline" href="#/orders">‹ 返回订单列表</a>' +
      '<section class="tk-order-hero ' + statusClass(order.status) + '">' +
      '<div class="tk-order-hero-top"><span class="tk-order-status ' + statusClass(order.status) + '" id="tk-order-status-pill">' + h(order.statusText) + '</span>' +
      '<span class="tk-order-no">' + h(order.orderNo) + '</span></div>' +
      '<h1 id="tk-order-status">' + h(order.statusText) + '</h1>' +
      '<p id="tk-order-eta">' + statusHint + '</p>' +
      '<div class="tk-progress"><span id="tk-progress-bar" style="width:' + orderProgress(order) + '%"></span></div>' +
      '</section>' +
      '<div class="tk-live-location" id="tk-live-location">' +
      '<span class="tk-live-dot"></span>' +
      '<div><strong id="tk-live-text">' + h(tracking.text) + '</strong>' +
      '<span id="tk-live-distance">' + (tracking.distanceText ? '距离收货地址 ' + h(tracking.distanceText) : '') + '</span></div>' +
      '<span class="tk-live-badge">实时</span>' +
      '</div>' +
      '<div class="tk-order-layout">' +
      '<div>' +
      '<div class="tk-panel tk-map-panel" id="tk-map-panel">' + deliveryMap(order) + '</div>' +
      '<div class="tk-panel"><h3 class="tk-panel-title">配送进度</h3><div id="tk-timeline">' + timelineHtml(order) + '</div></div>' +
      '<div class="tk-panel"><h3 class="tk-panel-title">订单信息</h3>' +
      '<ul class="tk-checkout-items">' + itemsHtml + '</ul>' +
      '<ul class="tk-fee-list">' +
      '<li><span>商品小计</span><span>' + money(order.amounts.itemsTotal) + '</span></li>' +
      '<li><span>打包费</span><span>' + money(order.amounts.packingFee) + '</span></li>' +
      '<li><span>配送费</span><span>' + money(order.amounts.deliveryFee) + '</span></li>' +
      (order.amounts.discount
        ? '<li class="tk-discount"><span>' + h(order.amounts.promotionText) + '</span><span>-' + money(order.amounts.discount) + '</span></li>'
        : '') +
      '<li class="tk-fee-total"><span>实付</span><span>' + money(order.amounts.total) + '</span></li>' +
      '</ul>' +
      '<div class="tk-order-meta">' +
      '<p><span>收货人</span>' + h(order.address.name) + ' ' + h(order.address.phone) + '</p>' +
      '<p><span>地址</span>' + h(order.address.region) + ' ' + h(order.address.detail) + '</p>' +
      (order.remark ? '<p><span>备注</span>' + h(order.remark) + '</p>' : '') +
      (order.payMethodText ? '<p><span>支付</span>' + h(order.payMethodText) + '</p>' : '') +
      (order.transactionNo ? '<p><span>交易号</span>' + h(order.transactionNo) + '</p>' : '') +
      '<p><span>下单时间</span>' + timeText(order.createdAt) + '</p>' +
      '</div></div>' +
      '</div>' +
      '<aside class="tk-order-side">' +
      '<div class="tk-rider-card" id="tk-rider-card">' + riderCardHtml(order) + '</div>' +
      '<div class="tk-panel"><h3 class="tk-panel-title">需要帮助？</h3>' +
      '<div class="tk-order-actions-col">' +
      (canUrge ? '<button class="btn btn-ghost btn-sm" data-tk="urge" data-id="' + order.id + '">🔔 催单（已催 ' + (order.urgeCount || 0) + ' 次）</button>' : '') +
      (cancelable ? '<button class="btn btn-danger btn-sm" data-tk="cancel-order" data-id="' + order.id + '">取消订单</button>' : '') +
      '<a class="btn btn-ghost btn-sm" href="#/merchant/' + order.merchantId + '">再来一单</a>' +
      '</div></div>' +
      '</aside></div>';
  }

  function riderCardHtml(order) {
    if (order.status === 'pending_payment') {
      return '<div class="tk-rider-empty"><span>💳</span><p>完成支付后骑手将开始取餐</p></div>';
    }
    if (order.status === 'cancelled') {
      return '<div class="tk-rider-empty"><span>🚫</span><p>订单已取消，暂无骑手</p></div>';
    }
    const rider = order.rider || { name: '王骑手', phone: '138****6721', avatar: '🛵' };
    const spe = order.status === 'delivering'
      ? '正在赶往收货地址（' + Math.round((order.riderPosition ? order.riderPosition.progress : 0) * 100) + '%）'
      : order.status === 'delivered'
        ? '已送达，感谢使用小肥外卖'
        : '骑手正在商家附近等待取餐';
    return (
      '<div class="tk-rider"><span class="tk-rider-avatar">' + h(rider.avatar) + '</span>' +
      '<div class="tk-rider-info"><strong>' + h(rider.name) + '</strong><span>' + spe + '</span></div>' +
      '<span class="tk-rider-phone">' + h(rider.phone) + '</span></div>' +
      '<div class="tk-rider-live" id="tk-rider-hint">' + spe + '</div>'
    );
  }

  async function pollOrderDetail(orderId) {
    try {
      const order = await api().get('/api/orders/' + orderId);
      const prev = state.activeOrder;
      state.activeOrder = order;
      if (!prev || prev.status !== order.status || prev.urgeCount !== order.urgeCount) {
        renderOrderDetailHtml(order);
        return;
      }
      const marker = document.getElementById('tk-rider-marker');
      if (marker && order.riderPosition) {
        const points = [
          [64, 178],
          [136, 92],
          [330, 58],
        ];
        const pos = pointAlong(points, order.riderPosition.progress || 0);
        marker.setAttribute('transform', 'translate(' + pos[0].toFixed(1) + ',' + pos[1].toFixed(1) + ')');
      }
      const bar = document.getElementById('tk-progress-bar');
      if (bar) bar.style.width = orderProgress(order) + '%';
      if (order.riderTracking) {
        const liveText = document.getElementById('tk-live-text');
        if (liveText) liveText.textContent = order.riderTracking.text;
        const liveDistance = document.getElementById('tk-live-distance');
        if (liveDistance) {
          liveDistance.textContent = order.riderTracking.distanceText
            ? '距离收货地址 ' + order.riderTracking.distanceText
            : '';
        }
      }
      const eta = document.getElementById('tk-order-eta');
      if (eta && order.status !== 'delivered' && order.status !== 'cancelled') {
        eta.textContent = '预计 ' + etaText(order.etaSeconds) + '后送达';
      }
      const hint = document.getElementById('tk-rider-hint');
      if (hint && order.status === 'delivering' && order.riderPosition) {
        hint.textContent = '正在赶往收货地址（' + Math.round(order.riderPosition.progress * 100) + '%）';
      }
    } catch (err) {
      /* 轮询失败则等待下一次 */
    }
  }

  /* ---------------------------- 地址管理 ---------------------------- */

  async function renderAddresses(query) {
    if (!api().hasToken()) {
      app().innerHTML = loginWall('登录后管理收货地址');
      return;
    }
    app().innerHTML = X().loadingBlock('正在加载收货地址…');
    const results = await Promise.all([api().get('/api/addresses'), api().get('/api/locations')]);
    const data = results[0];
    state.addresses = data.items;
    state.pois = results[1].items || [];
    const pickMode = query.from === 'checkout';
    state.editingAddress = null;

    const list = data.items.length
      ? data.items
          .map(function (address) {
            return (
              '<div class="tk-addr-card' + (address.isDefault ? ' is-default' : '') + '"' +
              (pickMode ? ' data-tk="addr-pick" data-id="' + address.id + '"' : '') + '>' +
              '<div class="tk-addr-main"><div class="tk-addr-top"><strong>' + h(address.name) + '</strong>' +
              '<span>' + h(address.phone) + '</span>' +
              '<span class="tk-addr-tag">' + h(address.label) + '</span>' +
              (address.isDefault ? '<span class="tk-addr-default">默认</span>' : '') + '</div>' +
              '<p>' + h(address.region) + ' ' + h(address.detail) + '</p></div>' +
              '<div class="tk-addr-actions">' +
              (address.isDefault ? '' : '<button class="tk-link-btn" data-tk="addr-default" data-id="' + address.id + '">设为默认</button>') +
              '<button class="tk-link-btn" data-tk="addr-edit" data-id="' + address.id + '">编辑</button>' +
              '<button class="tk-link-btn is-danger" data-tk="addr-del" data-id="' + address.id + '">删除</button>' +
              '</div></div>'
            );
          })
          .join('')
      : '<div class="tk-addr-empty"><p>还没有收货地址，添加一个吧</p></div>';

    app().innerHTML =
      '<a class="tk-back tk-back-inline" href="' + (pickMode ? '#/checkout' : '#/takeout') + '">‹ 返回</a>' +
      '<div class="page-head"><h1>收货地址</h1><p>' +
      (pickMode ? '选择一个地址用于本次配送' : '管理你的常用收货地址，支持浏览器定位') +
      '</p></div>' +
      '<div class="tk-addr-list">' + list + '</div>' +
      '<button class="btn btn-primary" data-tk="addr-new">+ 新增收货地址</button>' +
      '<form class="form-card tk-addr-form" data-tk-form="address" hidden></form>';
  }

  function addressFormHtml(address) {
    const value = address || {};
    const labels = ['家', '公司', '学校', '其他'];
    return (
      '<div class="form-section"><h3>' + (address ? '编辑收货地址' : '新增收货地址') + '</h3>' +
      '<div class="form-grid">' +
      '<div class="field"><label>收货人 <em>*</em></label><input name="name" maxlength="12" value="' + h(value.name || '') + '" placeholder="姓名" /></div>' +
      '<div class="field"><label>手机号 <em>*</em></label><input name="phone" maxlength="11" value="' + h(value.phone || '') + '" placeholder="11 位手机号" /></div>' +
      '<div class="field"><label>标签</label><select name="label">' +
      labels
        .map(function (label) {
          return '<option' + ((value.label || '家') === label ? ' selected' : '') + '>' + label + '</option>';
        })
        .join('') +
      '</select></div>' +
      '<div class="field"><label>所在区域 <em>*</em></label><input name="region" maxlength="60" value="' + h(value.region || '杭州市西湖区') + '" placeholder="例如：杭州市西湖区" /></div>' +
      '</div>' +
      '<div class="field" style="margin-top:14px;"><label>详细地址 <em>*</em></label>' +
      '<input name="detail" maxlength="80" value="' + h(value.detail || '') + '" placeholder="街道、楼栋、门牌号" /></div>' +
      '<div class="field" style="margin-top:14px;"><label>快速选择地标（自动填入精确坐标）</label>' +
      '<div class="tk-poi-list">' +
      (state.pois.length
        ? state.pois
            .map(function (poi) {
              return (
                '<button type="button" class="tk-poi" data-tk="addr-poi" data-lat="' + poi.lat + '" data-lng="' + poi.lng +
                '" data-region="' + h(poi.region) + '" data-detail="' + h(poi.detail) + '">' +
                '<strong>' + h(poi.name) + '</strong><small>' + h(poi.region) + ' ' + h(poi.detail) + '</small></button>'
              );
            })
            .join('')
        : '<span class="tk-muted">地点列表加载中…</span>') +
      '</div></div>' +
      '<div class="tk-addr-geo"><button type="button" class="btn btn-ghost btn-sm" data-tk="addr-geo">📍 使用当前定位</button>' +
      '<span id="tk-addr-geo-text">' + (value.lat ? '已记录坐标 ' + value.lat + ', ' + value.lng : '未记录坐标，将使用默认位置') + '</span></div>' +
      '<input type="hidden" name="lat" value="' + (value.lat || state.location.lat) + '" />' +
      '<input type="hidden" name="lng" value="' + (value.lng || state.location.lng) + '" />' +
      '<label class="tk-checkbox"><input type="checkbox" name="isDefault"' + (value.isDefault ? ' checked' : '') + ' /> 设为默认地址</label>' +
      '</div>' +
      '<div class="form-actions"><button type="button" class="btn btn-ghost" data-tk="addr-cancel">取消</button>' +
      '<button class="btn btn-primary" type="submit">保存地址</button></div>'
    );
  }

  function openAddressForm(address) {
    const form = document.querySelector('form[data-tk-form="address"]');
    if (!form) return;
    state.editingAddress = address || null;
    form.setAttribute('data-id', address ? String(address.id) : '');
    form.innerHTML = addressFormHtml(address);
    form.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function submitAddress(form, button) {
    const formData = new FormData(form);
    const payload = {
      name: String(formData.get('name') || '').trim(),
      phone: String(formData.get('phone') || '').trim(),
      label: String(formData.get('label') || '家'),
      region: String(formData.get('region') || '').trim(),
      detail: String(formData.get('detail') || '').trim(),
      lat: Number(formData.get('lat')) || state.location.lat,
      lng: Number(formData.get('lng')) || state.location.lng,
      isDefault: Boolean(formData.get('isDefault')),
    };
    const id = form.getAttribute('data-id');
    button.disabled = true;
    button.textContent = '保存中…';
    try {
      const saved = id ? await api().put('/api/addresses/' + id, payload) : await api().post('/api/addresses', payload);
      X().toast('地址已保存');
      if (currentQuery().get('from') === 'checkout') {
        X().go('#/checkout?addressId=' + saved.id);
      } else {
        renderAddresses({});
      }
    } catch (err) {
      X().toast(err.message, 'error');
      button.disabled = false;
      button.textContent = '保存地址';
    }
  }

  async function setDefaultAddress(id) {
    try {
      const address = state.addresses.find(function (item) {
        return String(item.id) === String(id);
      });
      if (!address) return;
      await api().put('/api/addresses/' + id, Object.assign({}, address, { isDefault: true }));
      X().toast('已设为默认地址');
      renderAddresses({ from: currentQuery().get('from') || '' });
    } catch (err) {
      X().toast(err.message, 'error');
    }
  }

  async function deleteAddress(id) {
    if (!window.confirm('确定要删除这个收货地址吗？')) return;
    try {
      await api().del('/api/addresses/' + id);
      X().toast('地址已删除');
      renderAddresses({ from: currentQuery().get('from') || '' });
    } catch (err) {
      X().toast(err.message, 'error');
    }
  }

  /* ---------------------------- 商户端控制台 ---------------------------- */

  function consoleDishRow(dish) {
    return (
      '<div class="tk-console-dish">' +
      '<span class="tk-console-emoji">' + h(dish.emoji) + '</span>' +
      '<div class="tk-console-dish-info"><strong>' + h(dish.name) + '</strong>' +
      '<span>' + h(dish.group) + ' · 月售 ' + dish.monthlySales + '</span></div>' +
      '<span class="tk-console-price">' + money(dish.price) + '</span>' +
      '<div class="tk-console-actions">' +
      '<button class="tk-link-btn" data-tk="dish-edit" data-id="' + dish.id + '">编辑</button>' +
      '<button class="tk-link-btn is-danger" data-tk="dish-del" data-id="' + dish.id + '">删除</button>' +
      '</div></div>'
    );
  }

  function consoleOrderRow(order) {
    const items = order.items
      .map(function (item) {
        return h(item.name) + ' ×' + item.qty;
      })
      .join('、');
    return (
      '<div class="tk-console-order">' +
      '<div class="tk-console-order-top">' +
      '<span class="tk-order-status ' + statusClass(order.status) + '">' + h(order.statusText) + '</span>' +
      '<span class="tk-console-order-no">' + h(order.orderNo) + ' · ' + X().relTime(order.createdAt) + '</span></div>' +
      '<p>' + items + '</p>' +
      '<div class="tk-console-order-foot"><span>' + h(order.address.name) + ' ' + h(order.address.phone) + ' · ' +
      h(order.address.region) + ' ' + h(order.address.detail) + '</span>' +
      '<strong>' + money(order.amounts.total) + '</strong></div></div>'
    );
  }

  async function renderMerchantConsole() {
    if (!api().hasToken()) {
      app().innerHTML = loginWall('登录后进入商户端');
      return;
    }
    app().innerHTML = X().loadingBlock('正在加载店铺数据…');
    let data;
    try {
      data = await api().get('/api/merchant/dashboard');
    } catch (err) {
      if (err.status === 403) {
        app().innerHTML = X().emptyBox(
          '🏪',
          '当前账号还不是商户',
          '使用「商户端」身份注册，即可拥有店铺、上架菜单并接收订单',
          '<button class="btn btn-primary" data-action="open-auth" data-mode="register">注册商户账号</button>'
        );
        return;
      }
      throw err;
    }
    state.consoleData = data;
    const merchant = data.merchant;
    const dishes = data.dishes || [];
    const orders = data.orders || [];

    app().innerHTML =
      '<div class="page-head"><h1>商户端 · ' + h(merchant.name) + '</h1>' +
      '<p>本店菜品 ' + dishes.length + ' 道 · 累计订单 ' + orders.length + ' 笔 · 营业额 ' + money(data.stats.revenue) +
      (merchant.isOpen === false ? ' · <span class="tk-closed">休息中</span>' : ' · <span class="tk-open">营业中</span>') +
      '</p></div>' +
      '<div class="tk-console-bar">' +
      '<a class="btn btn-primary btn-sm" href="#/takeout">🛵 去点外卖</a>' +
      '<a class="btn btn-ghost btn-sm" href="#/merchant/' + merchant.id + '">🏪 查看店铺页</a>' +
      '<button class="btn btn-soft btn-sm" data-tk="test-order">🧪 生成测试订单</button>' +
      '<span class="tk-console-bar-tip">订单每 5 秒自动刷新</span>' +
      '</div>' +
      '<div class="tk-console">' +
      '<section class="tk-panel"><h3 class="tk-panel-title">🏪 店铺信息</h3>' +
      '<form data-tk-form="shop">' +
      '<div class="form-grid">' +
      '<div class="field"><label>店铺名称</label><input name="name" maxlength="20" value="' + h(merchant.name) + '" /></div>' +
      '<div class="field"><label>起送价（元）</label><input name="minOrder" type="number" min="0" step="0.5" value="' + merchant.minOrder + '" /></div>' +
      '<div class="field"><label>配送费（元）</label><input name="deliveryFee" type="number" min="0" step="0.5" value="' + merchant.deliveryFee + '" /></div>' +
      '<div class="field"><label>营业状态</label><select name="isOpen">' +
      '<option value="1"' + (merchant.isOpen !== false ? ' selected' : '') + '>营业中</option>' +
      '<option value="0"' + (merchant.isOpen === false ? ' selected' : '') + '>休息中（暂停接单）</option></select></div>' +
      '</div>' +
      '<div class="field" style="margin-top:14px;"><label>店铺公告</label><textarea name="notice" maxlength="120">' +
      h(merchant.notice || '') + '</textarea></div>' +
      '<div class="form-actions"><a class="btn btn-ghost" href="#/merchant/' + merchant.id + '">查看店铺页</a>' +
      '<button class="btn btn-primary" type="submit">保存店铺信息</button></div></form></section>' +

      '<section class="tk-panel"><h3 class="tk-panel-title">🍽️ 菜单管理 <small>' + dishes.length + ' 道</small></h3>' +
      '<div class="tk-console-dishes">' +
      (dishes.length ? dishes.map(consoleDishRow).join('') : '<p class="tk-muted">还没有菜品，先添加第一道招牌菜吧。</p>') +
      '</div>' +
      '<form class="tk-dish-form" data-tk-form="dish" data-id="">' +
      '<h4 id="tk-dish-form-title">➕ 新增菜品</h4>' +
      '<div class="form-grid">' +
      '<div class="field"><label>菜品名称 <em>*</em></label><input name="name" maxlength="30" placeholder="例如：招牌红烧肉" /></div>' +
      '<div class="field"><label>价格（元） <em>*</em></label><input name="price" type="number" min="0.1" step="0.5" placeholder="例如：28" /></div>' +
      '<div class="field"><label>分组</label><input name="group" maxlength="12" value="招牌推荐" /></div>' +
      '<div class="field"><label>图标</label><select name="emoji">' +
      ['🍽️', '🍲', '🍜', '🍚', '🍖', '🥬', '🥗', '🍰', '🍵', '🥤', '🍢', '🦐', '🐟', '🥟', '🍳', '☕']
        .map(function (emoji) {
          return '<option>' + emoji + '</option>';
        })
        .join('') +
      '</select></div></div>' +
      '<div class="field" style="margin-top:14px;"><label>菜品描述</label><input name="desc" maxlength="80" placeholder="一句话描述这道菜的亮点" /></div>' +
      '<div class="form-actions"><button type="button" class="btn btn-ghost" data-tk="dish-reset">取消编辑</button>' +
      '<button class="btn btn-primary" type="submit">保存菜品</button></div></form></section>' +

      '<section class="tk-panel"><h3 class="tk-panel-title">🧾 本店订单 <small id="tk-console-orders-count">' + orders.length + ' 笔</small></h3>' +
      '<div class="tk-console-orders" id="tk-console-orders">' +
      (orders.length
        ? orders.map(consoleOrderRow).join('')
        : '<p class="tk-muted">还没有收到订单。可以点「生成测试订单」立即体验，或把店铺分享给朋友下单。</p>') +
      '</div></section></div>';

    startPoll(refreshConsoleOrders, 5000);
  }

  function refreshConsoleOrders() {
    return api()
      .get('/api/merchant/dashboard')
      .then(function (data) {
        const prevCount = state.consoleData ? state.consoleData.orders.length : 0;
        state.consoleData = data;
        const holder = document.getElementById('tk-console-orders');
        if (holder) {
          holder.innerHTML = data.orders.length
            ? data.orders.map(consoleOrderRow).join('')
            : '<p class="tk-muted">还没有收到订单。可以点「生成测试订单」立即体验，或把店铺分享给朋友下单。</p>';
        }
        const countEl = document.getElementById('tk-console-orders-count');
        if (countEl) countEl.textContent = data.orders.length + ' 笔';
        if (data.orders.length > prevCount) {
          X().toast('收到新订单，请及时处理');
        }
      })
      .catch(function () {
        /* 轮询失败时等待下一次 */
      });
  }

  function openDishForm(dish) {
    const form = document.querySelector('form[data-tk-form="dish"]');
    if (!form) return;
    form.setAttribute('data-id', dish ? String(dish.id) : '');
    const title = document.getElementById('tk-dish-form-title');
    if (title) title.textContent = dish ? '✏️ 编辑菜品：' + dish.name : '➕ 新增菜品';
    const set = function (name, value) {
      const field = form.querySelector('[name="' + name + '"]');
      if (field) field.value = value === undefined || value === null ? '' : value;
    };
    set('name', dish ? dish.name : '');
    set('price', dish ? dish.price : '');
    set('group', dish ? dish.group : '招牌推荐');
    set('emoji', dish ? dish.emoji : '🍽️');
    set('desc', dish ? dish.desc : '');
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function submitShop(form, button) {
    const formData = new FormData(form);
    button.disabled = true;
    button.textContent = '保存中…';
    try {
      await api().put('/api/merchant/profile', {
        name: String(formData.get('name') || '').trim(),
        notice: String(formData.get('notice') || '').trim(),
        minOrder: Number(formData.get('minOrder')) || 0,
        deliveryFee: Number(formData.get('deliveryFee')) || 0,
        isOpen: String(formData.get('isOpen')) === '1',
      });
      X().toast('店铺信息已更新');
      await renderMerchantConsole();
    } catch (err) {
      X().toast(err.message, 'error');
      button.disabled = false;
      button.textContent = '保存店铺信息';
    }
  }

  async function submitDish(form, button) {
    const formData = new FormData(form);
    const id = form.getAttribute('data-id');
    const payload = {
      name: String(formData.get('name') || '').trim(),
      price: Number(formData.get('price')) || 0,
      group: String(formData.get('group') || '招牌推荐').trim(),
      emoji: String(formData.get('emoji') || '🍽️'),
      desc: String(formData.get('desc') || '').trim(),
    };
    if (payload.name.length < 1) return X().toast('请填写菜品名称', 'error');
    if (!payload.price) return X().toast('请填写价格', 'error');
    button.disabled = true;
    button.textContent = '保存中…';
    try {
      if (id) await api().put('/api/merchant/dishes/' + id, payload);
      else await api().post('/api/merchant/dishes', payload);
      X().toast(id ? '菜品已更新' : '菜品已上架');
      await renderMerchantConsole();
    } catch (err) {
      X().toast(err.message, 'error');
      button.disabled = false;
      button.textContent = '保存菜品';
    }
  }

  async function deleteDish(id) {
    if (!window.confirm('确定要下架这道菜吗？')) return;
    try {
      await api().del('/api/merchant/dishes/' + id);
      X().toast('菜品已下架');
      await renderMerchantConsole();
    } catch (err) {
      X().toast(err.message, 'error');
    }
  }

  /* ---------------------------- 轮询与清理 ---------------------------- */

  function startPoll(task, interval) {
    cleanup();
    state.pollTimer = window.setInterval(function () {
      const main = app();
      if (!main || !main.firstElementChild) {
        cleanup();
        return;
      }
      task();
    }, interval || 3000);
  }

  function cleanup() {
    if (state.pollTimer) {
      window.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  /* ---------------------------- 事件绑定 ---------------------------- */

  function currentQuery() {
    const parts = window.location.hash.split('?');
    return new URLSearchParams(parts[1] || '');
  }

  document.addEventListener('click', function (event) {
    const target = event.target.closest('[data-tk]');
    if (!target) return;
    const action = target.getAttribute('data-tk');

    if (action === 'geo') {
      X().toast('正在获取定位…');
      requestGeoLocation().then(function (result) {
        if (!result.ok) {
          X().toast(result.message, 'error');
          return;
        }
        X().toast('定位成功');
        const route = X().parseHash();
        if (route.path === '/takeout') renderHome(route.query);
        else renderHome({});
      });
      return;
    }

    if (action === 'sort') {
      const route = X().parseHash();
      const query = Object.assign({}, route.query, { sort: target.getAttribute('data-sort') });
      X().go('#/takeout' + buildQuery(query));
      return;
    }

    if (action === 'order-scope') {
      X().go('#/orders?status=' + target.getAttribute('data-scope'));
      return;
    }

    if (action === 'inc' || action === 'dec') {
      const dishId = Number(target.getAttribute('data-id'));
      const dish = state.menu
        ? state.menu.dishes.find(function (item) {
            return item.id === dishId;
          })
        : null;
      if (!dish) return;
      changeQty(dish, action === 'inc' ? 1 : -1);
      updateDishControls(dishId);
      return;
    }

    if (action === 'toggle-cart') {
      const panel = document.getElementById('tk-cart-panel');
      if (!panel) return;
      panel.hidden = !panel.hidden;
      if (!panel.hidden) panel.innerHTML = cartPanelHtml();
      return;
    }

    if (action === 'clear') {
      state.cart = null;
      saveCart();
      if (state.menu) {
        document.querySelectorAll('.tk-qty[data-dish]').forEach(function (holder) {
          const dishId = Number(holder.getAttribute('data-dish'));
          holder.innerHTML = qtyControl(dishId, 0);
        });
      }
      refreshCartBar();
      const panel = document.getElementById('tk-cart-panel');
      if (panel) panel.hidden = true;
      return;
    }

    if (action === 'checkout') {
      if (!api().hasToken()) {
        X().openAuthModal('login');
        return;
      }
      const preview = cartPreview(state.menu ? state.menu.merchant : null);
      if (!state.menu || preview.count === 0) {
        X().toast('购物车是空的', 'error');
        return;
      }
      if (preview.itemsTotal < state.menu.merchant.minOrder) {
        X().toast('还差 ' + money(state.menu.merchant.minOrder - preview.itemsTotal) + ' 起送', 'error');
        return;
      }
      X().go('#/checkout');
      return;
    }

    if (action === 'cancel-order') {
      if (!window.confirm('确定要取消这个订单吗？')) return;
      api()
        .post('/api/orders/' + target.getAttribute('data-id') + '/cancel')
        .then(function () {
          X().toast('订单已取消');
          const route = X().parseHash();
          if (route.seg[0] === 'pay') X().go('#/takeout');
          else X().go('#/orders');
        })
        .catch(function (err) {
          X().toast(err.message, 'error');
        });
      return;
    }

    if (action === 'urge') {
      api()
        .post('/api/orders/' + target.getAttribute('data-id') + '/urge')
        .then(function (result) {
          X().toast(result.message);
          if (state.activeOrder) {
            state.activeOrder.urgeCount = result.urgeCount;
            renderOrderDetailHtml(state.activeOrder);
          }
        })
        .catch(function (err) {
          X().toast(err.message, 'error');
        });
      return;
    }

    if (action === 'test-order') {
      target.disabled = true;
      api()
        .post('/api/merchant/test-order')
        .then(function () {
          X().toast('已生成一笔测试订单');
          return refreshConsoleOrders();
        })
        .catch(function (err) {
          X().toast(err.message, 'error');
        })
        .then(function () {
          target.disabled = false;
        });
      return;
    }

    if (action === 'addr-new') {
      openAddressForm(null);
      return;
    }

    if (action === 'addr-edit') {
      const id = target.getAttribute('data-id');
      const address = state.addresses.find(function (item) {
        return String(item.id) === String(id);
      });
      openAddressForm(address);
      return;
    }

    if (action === 'addr-cancel') {
      const form = document.querySelector('form[data-tk-form="address"]');
      if (form) {
        form.hidden = true;
        form.innerHTML = '';
      }
      state.editingAddress = null;
      return;
    }

    if (action === 'addr-default') {
      setDefaultAddress(target.getAttribute('data-id'));
      return;
    }

    if (action === 'addr-del') {
      deleteAddress(target.getAttribute('data-id'));
      return;
    }

    if (action === 'addr-geo') {
      const form = document.querySelector('form[data-tk-form="address"]');
      X().toast('正在获取定位…');
      requestGeoLocation().then(function (result) {
        if (!result.ok) {
          X().toast(result.message, 'error');
          return;
        }
        if (form) {
          const latInput = form.querySelector('input[name="lat"]');
          const lngInput = form.querySelector('input[name="lng"]');
          if (latInput) latInput.value = result.location.lat;
          if (lngInput) lngInput.value = result.location.lng;
          const text = document.getElementById('tk-addr-geo-text');
          if (text) text.textContent = '已记录坐标 ' + result.location.lat + ', ' + result.location.lng;
        }
        X().toast('已填入当前坐标');
      });
      return;
    }

    if (action === 'addr-poi') {
      const form = document.querySelector('form[data-tk-form="address"]');
      if (!form) return;
      const fill = function (name, value) {
        const field = form.querySelector('[name="' + name + '"]');
        if (field) field.value = value;
      };
      fill('region', target.getAttribute('data-region'));
      fill('detail', target.getAttribute('data-detail'));
      fill('lat', target.getAttribute('data-lat'));
      fill('lng', target.getAttribute('data-lng'));
      const text = document.getElementById('tk-addr-geo-text');
      if (text) text.textContent = '已精确定位：' + target.getAttribute('data-lat') + ', ' + target.getAttribute('data-lng');
      X().toast('已填入精确坐标');
      return;
    }

    if (action === 'dish-edit') {
      const id = Number(target.getAttribute('data-id'));
      const dish =
        state.consoleData &&
        (state.consoleData.dishes || []).find(function (item) {
          return item.id === id;
        });
      if (dish) openDishForm(dish);
      return;
    }

    if (action === 'dish-del') {
      deleteDish(target.getAttribute('data-id'));
      return;
    }

    if (action === 'dish-reset') {
      openDishForm(null);
      return;
    }

    if (action === 'addr-pick') {
      X().go('#/checkout?addressId=' + target.getAttribute('data-id'));
    }
  });

  document.addEventListener('submit', function (event) {
    const form = event.target.closest('form[data-tk-form]');
    if (!form) return;
    const kind = form.getAttribute('data-tk-form');

    if (kind === 'search') {
      event.preventDefault();
      const input = form.querySelector('input[name="q"]');
      const keyword = input ? input.value.trim() : '';
      X().go('#/takeout' + buildQuery({ q: keyword }));
      return;
    }

    if (kind === 'order') {
      event.preventDefault();
      submitOrder(form, form.querySelector('button[type="submit"]'));
      return;
    }

    if (kind === 'pay') {
      event.preventDefault();
      submitPay(form, form.querySelector('button[type="submit"]'));
      return;
    }

    if (kind === 'address') {
      event.preventDefault();
      submitAddress(form, form.querySelector('button[type="submit"]'));
      return;
    }

    if (kind === 'shop') {
      event.preventDefault();
      submitShop(form, form.querySelector('button[type="submit"]'));
      return;
    }

    if (kind === 'dish') {
      event.preventDefault();
      submitDish(form, form.querySelector('button[type="submit"]'));
    }
  });

  window.Takeout = {
    cleanup: cleanup,
    renderHome: renderHome,
    renderMerchant: renderMerchant,
    renderCheckout: renderCheckout,
    renderPay: renderPay,
    renderOrders: renderOrders,
    renderOrderDetail: renderOrderDetail,
    renderAddresses: renderAddresses,
    renderMerchantConsole: renderMerchantConsole,
  };

  loadLocation();
  loadCart();
})();
