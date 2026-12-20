'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const lib = require('./lib');
const { buildSeed } = require('./seed');
const { buildTakeoutSeed } = require('./takeout-seed');

const PORT = Number(process.env.PORT || 8000);
const HOST = '0.0.0.0';
const CLIENT_DIR = path.resolve(__dirname, '..', 'client');
const DATA_FILE = path.join(os.tmpdir(), 'xiaofeiwaimai', 'data.json');

const CATEGORY_META = [
  { name: '家常菜', emoji: '🍲', desc: '一日三餐的稳妥选择' },
  { name: '川菜', emoji: '🌶️', desc: '无辣不欢的江湖' },
  { name: '烘焙', emoji: '🥐', desc: '烤箱里的温柔香气' },
  { name: '甜品', emoji: '🍰', desc: '给生活加点糖' },
  { name: '汤羹', emoji: '🥣', desc: '一碗热汤的慰藉' },
  { name: '早餐', emoji: '🍳', desc: '认真对待每个清晨' },
  { name: '素食', emoji: '🥬', desc: '清爽也能很有滋味' },
  { name: '海鲜', emoji: '🦐', desc: '来自海边的鲜甜' },
];

const DIFFICULTIES = ['简单', '中等', '进阶'];

const state = {
  users: [],
  recipes: [],
  comments: [],
  merchants: [],
  dishes: [],
  addresses: [],
  orders: [],
  meta: { userId: 0, recipeId: 0, commentId: 0, addressId: 0, orderId: 0, orderSeq: 0 },
};

/* ------------------------------------------------------------------ */
/* 数据初始化与持久化                                                  */
/* ------------------------------------------------------------------ */

function normalizeRecipe(recipe) {
  return Object.assign({}, recipe, {
    tags: Array.isArray(recipe.tags) ? recipe.tags : [],
    ingredients: Array.isArray(recipe.ingredients) ? recipe.ingredients : [],
    steps: Array.isArray(recipe.steps) ? recipe.steps : [],
    likedBy: Array.isArray(recipe.likedBy) ? recipe.likedBy : [],
    favoritedBy: Array.isArray(recipe.favoritedBy) ? recipe.favoritedBy : [],
    baseLikes: Number(recipe.baseLikes) || 0,
    views: Number(recipe.views) || 0,
  });
}

function seedState() {
  const seed = buildSeed();
  state.users = seed.users.map((user) => {
    const { salt, passwordHash } = lib.hashPassword(user.password);
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      avatar: user.avatar,
      bio: user.bio,
      location: user.location,
      createdAt: user.createdAt,
      role: user.role === 'merchant' ? 'merchant' : 'user',
      balance: typeof user.balance === 'number' ? user.balance : 200,
      salt,
      passwordHash,
    };
  });
  state.recipes = seed.recipes.map(normalizeRecipe);
  state.comments = seed.comments.map((comment) =>
    Object.assign({}, comment, { likedBy: Array.isArray(comment.likedBy) ? comment.likedBy : [] })
  );
  state.meta = Object.assign({ userId: 0, recipeId: 0, commentId: 0 }, seed.meta);
  ensureTakeoutState();
}

function loadState() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (
      data &&
      Array.isArray(data.users) &&
      Array.isArray(data.recipes) &&
      Array.isArray(data.comments) &&
      data.users.length > 0 &&
      data.recipes.length > 0
    ) {
      state.users = data.users;
      state.recipes = data.recipes.map(normalizeRecipe);
      state.comments = data.comments.map((comment) =>
        Object.assign({}, comment, { likedBy: Array.isArray(comment.likedBy) ? comment.likedBy : [] })
      );
      state.meta = Object.assign({ userId: 0, recipeId: 0, commentId: 0 }, data.meta);
      state.merchants = Array.isArray(data.merchants) ? data.merchants : [];
      state.dishes = Array.isArray(data.dishes) ? data.dishes : [];
      state.addresses = Array.isArray(data.addresses) ? data.addresses : [];
      state.orders = Array.isArray(data.orders) ? data.orders : [];
      ensureTakeoutState();
      return;
    }
  } catch (err) {
    /* 首次启动或数据损坏时回退到种子数据 */
  }
  seedState();
}

let saveTimer = null;
let savePending = false;

/* 外卖模块数据兜底：老数据文件缺少商家、地址或订单时自动补齐 */
function ensureTakeoutState() {
  const seed = buildTakeoutSeed();
  if (!Array.isArray(state.merchants) || state.merchants.length === 0) state.merchants = seed.merchants;
  if (!Array.isArray(state.dishes) || state.dishes.length === 0) state.dishes = seed.dishes;
  if (!Array.isArray(state.addresses)) state.addresses = [];
  if (!Array.isArray(state.orders)) state.orders = [];
  state.merchants.forEach(function (merchant) {
    if (typeof merchant.ownerId !== 'number') merchant.ownerId = merchant.id === 1 ? 6 : 0;
    if (typeof merchant.isOpen !== 'boolean') merchant.isOpen = true;
    if (!Array.isArray(merchant.promotions)) merchant.promotions = [];
    if (!Array.isArray(merchant.tags)) merchant.tags = [];
  });
  const maxMerchantId = state.merchants.reduce(function (max, item) {
    return Math.max(max, Number(item.id) || 0);
  }, 0);
  const maxDishId = state.dishes.reduce(function (max, item) {
    return Math.max(max, Number(item.id) || 0);
  }, 0);
  const maxUserId = state.users.reduce(function (max, item) {
    return Math.max(max, Number(item.id) || 0);
  }, 0);
  const maxOrderId = state.orders.reduce(function (max, item) {
    return Math.max(max, Number(item.id) || 0);
  }, 0);
  const maxAddressId = state.addresses.reduce(function (max, item) {
    return Math.max(max, Number(item.id) || 0);
  }, 0);
  state.meta = Object.assign(
    { userId: 0, recipeId: 0, commentId: 0, addressId: 0, orderId: 0, orderSeq: 0, merchantId: maxMerchantId, dishId: maxDishId },
    state.meta
  );
  state.meta.userId = Math.max(Number(state.meta.userId) || 0, maxUserId);
  state.meta.merchantId = Math.max(Number(state.meta.merchantId) || 0, maxMerchantId);
  state.meta.dishId = Math.max(Number(state.meta.dishId) || 0, maxDishId);
  state.meta.orderId = Math.max(Number(state.meta.orderId) || 0, maxOrderId);
  state.meta.addressId = Math.max(Number(state.meta.addressId) || 0, maxAddressId);
  state.users.forEach(function (user) {
    if (typeof user.balance !== 'number') user.balance = 200;
    if (user.role !== 'merchant') user.role = 'user';
  });
}

function persist() {
  savePending = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    savePending = false;
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      const tmpFile = DATA_FILE + '.tmp';
      fs.writeFileSync(tmpFile, JSON.stringify(state));
      fs.renameSync(tmpFile, DATA_FILE);
    } catch (err) {
      console.warn('[xiaofeiwaimai] 数据持久化失败：' + err.message);
    }
  }, 200);
  if (saveTimer && typeof saveTimer.unref === 'function') saveTimer.unref();
}

function flush() {
  if (!savePending) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  savePending = false;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(state));
  } catch (err) {
    /* 忽略退出时的持久化错误 */
  }
}

/* ------------------------------------------------------------------ */
/* 业务辅助                                                            */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function findUserById(id) {
  return state.users.find((user) => user.id === id) || null;
}

function findUserByName(username) {
  const key = String(username || '').trim().toLowerCase();
  return state.users.find((user) => user.username.toLowerCase() === key) || null;
}

function findRecipe(id) {
  return state.recipes.find((recipe) => recipe.id === id) || null;
}

function commentsOf(recipeId) {
  return state.comments.filter((comment) => comment.recipeId === recipeId);
}

function likeCount(recipe) {
  return recipe.baseLikes + recipe.likedBy.length;
}

function hotScore(recipe) {
  return (
    likeCount(recipe) * 4 +
    recipe.favoritedBy.length * 3 +
    commentsOf(recipe.id).length * 5 +
    recipe.views / 40
  );
}

function briefAuthor(user) {
  if (!user) return { id: 0, nickname: '匿名厨师', avatar: '🍽️' };
  return { id: user.id, nickname: user.nickname, avatar: user.avatar };
}

function userStats(user) {
  const owned = state.recipes.filter((recipe) => recipe.authorId === user.id);
  let likesReceived = 0;
  let favoritesReceived = 0;
  owned.forEach((recipe) => {
    likesReceived += likeCount(recipe);
    favoritesReceived += recipe.favoritedBy.length;
  });
  return {
    recipes: owned.length,
    likesReceived: likesReceived,
    favoritesReceived: favoritesReceived,
  };
}

function publicUser(user, viewer) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    nickname: user.nickname,
    avatar: user.avatar,
    bio: user.bio,
    location: user.location,
    createdAt: user.createdAt,
    role: user.role === 'merchant' ? 'merchant' : 'user',
    stats: userStats(user),
    isSelf: Boolean(viewer && viewer.id === user.id),
  };
}

function recipeSummary(recipe, viewer) {
  return {
    id: recipe.id,
    title: recipe.title,
    summary: recipe.summary,
    category: recipe.category,
    tags: recipe.tags,
    cover: recipe.cover,
    difficulty: recipe.difficulty,
    timeMinutes: recipe.timeMinutes,
    servings: recipe.servings,
    calories: recipe.calories,
    createdAt: recipe.createdAt,
    views: recipe.views,
    likes: likeCount(recipe),
    favorites: recipe.favoritedBy.length,
    commentCount: commentsOf(recipe.id).length,
    author: briefAuthor(findUserById(recipe.authorId)),
    liked: Boolean(viewer && recipe.likedBy.indexOf(viewer.id) !== -1),
    favorited: Boolean(viewer && recipe.favoritedBy.indexOf(viewer.id) !== -1),
  };
}

function recipeDetail(recipe, viewer) {
  return Object.assign(recipeSummary(recipe, viewer), {
    ingredients: recipe.ingredients,
    steps: recipe.steps,
    author: publicUser(findUserById(recipe.authorId), viewer),
    isOwner: Boolean(viewer && viewer.id === recipe.authorId),
  });
}

function commentDto(comment, viewer) {
  return {
    id: comment.id,
    recipeId: comment.recipeId,
    content: comment.content,
    createdAt: comment.createdAt,
    likes: comment.likedBy.length,
    liked: Boolean(viewer && comment.likedBy.indexOf(viewer.id) !== -1),
    user: briefAuthor(findUserById(comment.userId)),
  };
}

function requireText(value, field, min, max) {
  const text = String(value == null ? '' : value).trim();
  if (text.length < min) throw new HttpError(400, field + '至少需要 ' + min + ' 个字符');
  if (text.length > max) throw new HttpError(400, field + '不能超过 ' + max + ' 个字符');
  return text;
}

function sanitizeCover(input, fallbackEmoji) {
  const source = input && typeof input === 'object' ? input : {};
  const emoji = String(source.emoji || fallbackEmoji || '🍽️').slice(0, 8);
  const color = (value, def) => (/^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value) : def);
  return {
    emoji: emoji,
    from: color(source.from, '#ffb347'),
    to: color(source.to, '#ff6b35'),
  };
}

function normalizeIngredients(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => ({
      name: String((item && item.name) || '').trim().slice(0, 40),
      amount: String((item && item.amount) || '').trim().slice(0, 40),
    }))
    .filter((item) => item.name)
    .slice(0, 30);
}

function normalizeSteps(input) {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => (typeof item === 'string' ? item : (item && item.text) || ''))
    .map((text) => String(text).trim())
    .filter(Boolean)
    .slice(0, 30);
}

/* ------------------------------------------------------------------ */
/* 路由表                                                              */
/* ------------------------------------------------------------------ */

const routes = [];

function compilePattern(pattern) {
  const keys = [];
  const source = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, (match) => (match === ':' ? ':' : '\\' + match))
    .replace(/:([A-Za-z]+)/g, (match, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { re: new RegExp('^' + source + '$'), keys: keys };
}

function route(method, pattern, handler, options) {
  const compiled = compilePattern(pattern);
  routes.push({
    method: method,
    re: compiled.re,
    keys: compiled.keys,
    handler: handler,
    auth: Boolean(options && options.auth),
  });
}

function matchRoute(method, pathname) {
  for (let i = 0; i < routes.length; i += 1) {
    const item = routes[i];
    if (item.method !== method) continue;
    const match = item.re.exec(pathname);
    if (!match) continue;
    const params = {};
    item.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(match[index + 1]);
    });
    return { route: item, params: params };
  }
  return null;
}

/* ----------------------------- 认证 ------------------------------- */

route('POST', '/api/auth/register', function (ctx) {
  const username = requireText(ctx.body.username, '账号', 3, 20);
  if (!/^[A-Za-z0-9_]+$/.test(username)) throw new HttpError(400, '账号只能包含字母、数字和下划线');
  const password = requireText(ctx.body.password, '密码', 6, 64);
  const isMerchant = ctx.body.role === 'merchant';
  let shopName = '';
  if (isMerchant) shopName = requireText(ctx.body.shopName, '店铺名称', 2, 20);
  const nickname = isMerchant
    ? shopName
    : ctx.body.nickname
      ? requireText(ctx.body.nickname, '昵称', 1, 16)
      : username;
  if (findUserByName(username)) throw new HttpError(409, '该账号已被注册');

  const { salt, passwordHash } = lib.hashPassword(password);
  const user = {
    id: state.meta.userId + 1,
    username: username,
    nickname: nickname,
    avatar: isMerchant ? '🏪' : String(ctx.body.avatar || '🧑‍🍳').slice(0, 8),
    bio: isMerchant ? '新店开业，欢迎光临。' : '这位厨师正在想第一句签名。',
    location: isMerchant ? '杭州' : '未知星球',
    createdAt: lib.nowIso(),
    role: isMerchant ? 'merchant' : 'user',
    balance: 200,
    salt: salt,
    passwordHash: passwordHash,
  };
  state.meta.userId = user.id;
  state.users.push(user);

  let merchantId = null;
  if (isMerchant) {
    const offset = function () {
      return (Math.random() - 0.5) * 0.016;
    };
    const merchant = {
      id: state.meta.merchantId + 1,
      name: shopName,
      category: String(ctx.body.category || '家常菜').slice(0, 10),
      emoji: '🏪',
      cover: { emoji: '🏪', from: '#ffb347', to: '#ff6b35' },
      rating: 5,
      monthlySales: 0,
      deliveryFee: 3,
      minOrder: 15,
      packingFee: 1,
      baseMinutes: 20,
      lat: Math.round((30.2741 + offset()) * 1000000) / 1000000,
      lng: Math.round((120.1551 + offset()) * 1000000) / 1000000,
      notice: '新店开业，欢迎品尝，可在商户端随时更新菜单。',
      promotions: [{ threshold: 30, reduce: 5 }],
      tags: ['新店开业'],
      ownerId: user.id,
      isOpen: true,
      createdAt: lib.nowIso(),
    };
    state.meta.merchantId = merchant.id;
    state.merchants.push(merchant);
    merchantId = merchant.id;
  }

  persist();
  return {
    token: lib.createToken(user.id),
    user: publicUser(user, user),
    role: user.role,
    merchantId: merchantId,
  };
});

route('POST', '/api/auth/login', function (ctx) {
  const username = String(ctx.body.username || '').trim();
  const password = String(ctx.body.password || '');
  const user = findUserByName(username);
  if (!user || !lib.verifyPassword(password, user.salt, user.passwordHash)) {
    throw new HttpError(401, '账号或密码不正确');
  }
  return { token: lib.createToken(user.id), user: publicUser(user, user) };
});

/* ----------------------------- 社区数据 ---------------------------- */

route('GET', '/api/health', function () {
  return { status: 'ok', service: 'xiaofeiwaimai', time: lib.nowIso() };
});

route('GET', '/api/categories', function () {
  return {
    items: CATEGORY_META.map((meta) => ({
      name: meta.name,
      emoji: meta.emoji,
      desc: meta.desc,
      count: state.recipes.filter((recipe) => recipe.category === meta.name).length,
    })),
  };
});

route('GET', '/api/stats', function () {
  const likes = state.recipes.reduce((sum, recipe) => sum + likeCount(recipe), 0);
  return {
    recipes: state.recipes.length,
    users: state.users.length,
    comments: state.comments.length,
    likes: likes,
    categories: CATEGORY_META.length,
  };
});

route('GET', '/api/recipes', function (ctx) {
  const query = ctx.query;
  const keyword = String(query.q || '').trim().toLowerCase();
  const category = String(query.category || '').trim();
  const sort = String(query.sort || 'hot');
  const page = lib.clampInt(query.page, 1, 1, 9999);
  const pageSize = lib.clampInt(query.pageSize, 9, 1, 24);

  let list = state.recipes.slice();

  if (category && category !== '全部') {
    list = list.filter((recipe) => recipe.category === category);
  }

  if (keyword) {
    list = list.filter((recipe) => {
      const author = findUserById(recipe.authorId);
      const haystack = [
        recipe.title,
        recipe.summary,
        recipe.category,
        recipe.tags.join(' '),
        recipe.ingredients.map((item) => item.name).join(' '),
        author ? author.nickname : '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.indexOf(keyword) !== -1;
    });
  }

  if (sort === 'new') {
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  } else if (sort === 'likes') {
    list.sort((a, b) => likeCount(b) - likeCount(a));
  } else if (sort === 'quick') {
    list.sort((a, b) => a.timeMinutes - b.timeMinutes);
  } else {
    list.sort((a, b) => hotScore(b) - hotScore(a));
  }

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const items = list.slice(start, start + pageSize).map((recipe) => recipeSummary(recipe, ctx.user));

  return {
    items: items,
    total: total,
    page: safePage,
    pageSize: pageSize,
    totalPages: totalPages,
    hasMore: safePage < totalPages,
  };
});

route('GET', '/api/recipes/:id', function (ctx) {
  const recipe = findRecipe(Number(ctx.params.id));
  if (!recipe) throw new HttpError(404, '这道菜谱不存在或已被删除');
  recipe.views += 1;
  persist();
  return recipeDetail(recipe, ctx.user);
});

route('POST', '/api/recipes', function (ctx) {
  const body = ctx.body;
  const title = requireText(body.title, '菜谱名称', 2, 60);
  const summary = requireText(body.summary, '菜谱简介', 5, 300);
  const category = requireText(body.category, '菜谱分类', 1, 12);
  const difficulty = DIFFICULTIES.indexOf(body.difficulty) !== -1 ? body.difficulty : '简单';
  const ingredients = normalizeIngredients(body.ingredients);
  const steps = normalizeSteps(body.steps);
  if (ingredients.length < 1) throw new HttpError(400, '至少填写一种食材');
  if (steps.length < 1) throw new HttpError(400, '至少填写一个步骤');

  const recipe = {
    id: state.meta.recipeId + 1,
    title: title,
    summary: summary,
    category: category,
    tags: Array.isArray(body.tags)
      ? body.tags.map((tag) => String(tag).trim().slice(0, 12)).filter(Boolean).slice(0, 6)
      : String(body.tags || '')
          .split(/[,，\s]+/)
          .map((tag) => tag.trim().slice(0, 12))
          .filter(Boolean)
          .slice(0, 6),
    cover: sanitizeCover(body.cover, '🍽️'),
    difficulty: difficulty,
    timeMinutes: lib.clampInt(body.timeMinutes, 30, 1, 1440),
    servings: String(body.servings || '2 人份').slice(0, 16),
    calories: lib.clampInt(body.calories, 0, 0, 9999),
    ingredients: ingredients,
    steps: steps,
    authorId: ctx.user.id,
    createdAt: lib.nowIso(),
    views: 0,
    baseLikes: 0,
    likedBy: [],
    favoritedBy: [],
  };
  state.meta.recipeId = recipe.id;
  state.recipes.unshift(recipe);
  persist();
  return recipeDetail(recipe, ctx.user);
}, { auth: true });

route('PUT', '/api/recipes/:id', function (ctx) {
  const recipe = findRecipe(Number(ctx.params.id));
  if (!recipe) throw new HttpError(404, '这道菜谱不存在或已被删除');
  if (recipe.authorId !== ctx.user.id) throw new HttpError(403, '只能编辑自己发布的菜谱');

  const body = ctx.body;
  if (body.title !== undefined) recipe.title = requireText(body.title, '菜谱名称', 2, 60);
  if (body.summary !== undefined) recipe.summary = requireText(body.summary, '菜谱简介', 5, 300);
  if (body.category !== undefined) recipe.category = requireText(body.category, '菜谱分类', 1, 12);
  if (body.difficulty !== undefined && DIFFICULTIES.indexOf(body.difficulty) !== -1) {
    recipe.difficulty = body.difficulty;
  }
  if (body.timeMinutes !== undefined) recipe.timeMinutes = lib.clampInt(body.timeMinutes, 30, 1, 1440);
  if (body.servings !== undefined) recipe.servings = String(body.servings).slice(0, 16);
  if (body.calories !== undefined) recipe.calories = lib.clampInt(body.calories, 0, 0, 9999);
  if (body.ingredients !== undefined) recipe.ingredients = normalizeIngredients(body.ingredients);
  if (body.steps !== undefined) recipe.steps = normalizeSteps(body.steps);
  if (body.cover !== undefined) recipe.cover = sanitizeCover(body.cover, recipe.cover.emoji);
  if (body.tags !== undefined) {
    recipe.tags = Array.isArray(body.tags)
      ? body.tags.map((tag) => String(tag).trim().slice(0, 12)).filter(Boolean).slice(0, 6)
      : String(body.tags)
          .split(/[,，\s]+/)
          .map((tag) => tag.trim().slice(0, 12))
          .filter(Boolean)
          .slice(0, 6);
  }
  persist();
  return recipeDetail(recipe, ctx.user);
}, { auth: true });

route('DELETE', '/api/recipes/:id', function (ctx) {
  const id = Number(ctx.params.id);
  const index = state.recipes.findIndex((recipe) => recipe.id === id);
  if (index === -1) throw new HttpError(404, '这道菜谱不存在或已被删除');
  if (state.recipes[index].authorId !== ctx.user.id) throw new HttpError(403, '只能删除自己发布的菜谱');
  state.recipes.splice(index, 1);
  state.comments = state.comments.filter((comment) => comment.recipeId !== id);
  persist();
  return { deleted: id };
}, { auth: true });

route('POST', '/api/recipes/:id/like', function (ctx) {
  const recipe = findRecipe(Number(ctx.params.id));
  if (!recipe) throw new HttpError(404, '这道菜谱不存在或已被删除');
  const index = recipe.likedBy.indexOf(ctx.user.id);
  if (index === -1) recipe.likedBy.push(ctx.user.id);
  else recipe.likedBy.splice(index, 1);
  persist();
  return { liked: index === -1, likes: likeCount(recipe) };
}, { auth: true });

route('POST', '/api/recipes/:id/favorite', function (ctx) {
  const recipe = findRecipe(Number(ctx.params.id));
  if (!recipe) throw new HttpError(404, '这道菜谱不存在或已被删除');
  const index = recipe.favoritedBy.indexOf(ctx.user.id);
  if (index === -1) recipe.favoritedBy.push(ctx.user.id);
  else recipe.favoritedBy.splice(index, 1);
  persist();
  return { favorited: index === -1, favorites: recipe.favoritedBy.length };
}, { auth: true });

/* ----------------------------- 评论 ------------------------------- */

route('GET', '/api/recipes/:id/comments', function (ctx) {
  const recipeId = Number(ctx.params.id);
  if (!findRecipe(recipeId)) throw new HttpError(404, '这道菜谱不存在或已被删除');
  const items = commentsOf(recipeId)
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((comment) => commentDto(comment, ctx.user));
  return { items: items, total: items.length };
});

route('POST', '/api/recipes/:id/comments', function (ctx) {
  const recipe = findRecipe(Number(ctx.params.id));
  if (!recipe) throw new HttpError(404, '这道菜谱不存在或已被删除');
  const content = requireText(ctx.body.content, '评论内容', 1, 500);
  const comment = {
    id: state.meta.commentId + 1,
    recipeId: recipe.id,
    userId: ctx.user.id,
    content: content,
    createdAt: lib.nowIso(),
    likedBy: [],
  };
  state.meta.commentId = comment.id;
  state.comments.push(comment);
  persist();
  return commentDto(comment, ctx.user);
}, { auth: true });

route('DELETE', '/api/comments/:id', function (ctx) {
  const id = Number(ctx.params.id);
  const index = state.comments.findIndex((comment) => comment.id === id);
  if (index === -1) throw new HttpError(404, '评论不存在');
  const comment = state.comments[index];
  const recipe = findRecipe(comment.recipeId);
  const isCommentOwner = comment.userId === ctx.user.id;
  const isRecipeOwner = Boolean(recipe && recipe.authorId === ctx.user.id);
  if (!isCommentOwner && !isRecipeOwner) throw new HttpError(403, '没有权限删除这条评论');
  state.comments.splice(index, 1);
  persist();
  return { deleted: id };
}, { auth: true });

route('POST', '/api/comments/:id/like', function (ctx) {
  const comment = state.comments.find((item) => item.id === Number(ctx.params.id));
  if (!comment) throw new HttpError(404, '评论不存在');
  const index = comment.likedBy.indexOf(ctx.user.id);
  if (index === -1) comment.likedBy.push(ctx.user.id);
  else comment.likedBy.splice(index, 1);
  persist();
  return { liked: index === -1, likes: comment.likedBy.length };
}, { auth: true });

/* ----------------------------- 排行 / 用户 ------------------------- */

route('GET', '/api/rankings', function (ctx) {
  const type = String(ctx.query.type || 'hot');
  let list = state.recipes.slice();
  if (type === 'favorite') {
    list.sort((a, b) => b.favoritedBy.length - a.favoritedBy.length || likeCount(b) - likeCount(a));
  } else if (type === 'new') {
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  } else if (type === 'quick') {
    list.sort((a, b) => a.timeMinutes - b.timeMinutes);
  } else {
    list.sort((a, b) => hotScore(b) - hotScore(a));
  }
  return { type: type, items: list.slice(0, 12).map((recipe) => recipeSummary(recipe, ctx.user)) };
});

route('GET', '/api/users/:id', function (ctx) {
  const user = findUserById(Number(ctx.params.id));
  if (!user) throw new HttpError(404, '这位厨师还没有加入社区');
  const recipes = state.recipes
    .filter((recipe) => recipe.authorId === user.id)
    .sort((a, b) => hotScore(b) - hotScore(a))
    .map((recipe) => recipeSummary(recipe, ctx.user));
  return { user: publicUser(user, ctx.user), recipes: recipes };
});

route('GET', '/api/me', function (ctx) {
  const recipes = state.recipes.filter((recipe) => recipe.authorId === ctx.user.id);
  return {
    user: publicUser(ctx.user, ctx.user),
    balance: Math.round((ctx.user.balance || 0) * 100) / 100,
    role: ctx.user.role === 'merchant' ? 'merchant' : 'user',
    merchantId: (state.merchants.find(function (merchant) {
      return merchant.ownerId === ctx.user.id;
    }) || {}).id || null,
    counts: {
      recipes: recipes.length,
      favorites: state.recipes.filter((recipe) => recipe.favoritedBy.indexOf(ctx.user.id) !== -1).length,
      likes: state.recipes.filter((recipe) => recipe.likedBy.indexOf(ctx.user.id) !== -1).length,
    },
  };
}, { auth: true });

route('GET', '/api/me/recipes', function (ctx) {
  const items = state.recipes
    .filter((recipe) => recipe.authorId === ctx.user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((recipe) => recipeSummary(recipe, ctx.user));
  return { items: items, total: items.length };
}, { auth: true });

route('GET', '/api/me/favorites', function (ctx) {
  const items = state.recipes
    .filter((recipe) => recipe.favoritedBy.indexOf(ctx.user.id) !== -1)
    .map((recipe) => recipeSummary(recipe, ctx.user));
  return { items: items, total: items.length };
}, { auth: true });

route('GET', '/api/me/likes', function (ctx) {
  const items = state.recipes
    .filter((recipe) => recipe.likedBy.indexOf(ctx.user.id) !== -1)
    .map((recipe) => recipeSummary(recipe, ctx.user));
  return { items: items, total: items.length };
}, { auth: true });

/* ------------------------------------------------------------------ */
/* 外卖：商家、地址、下单、支付与模拟配送                              */
/* ------------------------------------------------------------------ */

const TAKEOUT_CATEGORIES = ['快餐', '家常菜', '川湘菜', '甜品饮品', '烧烤夜宵', '轻食', '早餐', '海鲜'];

const LOCATION_POIS = [
  { name: '西湖文化广场', region: '杭州市拱墅区', detail: '环城北路 208 号', lat: 30.2798, lng: 120.1608 },
  { name: '文三路地铁站', region: '杭州市西湖区', detail: '文三路与古翠路交叉口', lat: 30.2749, lng: 120.1398 },
  { name: '黄龙体育中心', region: '杭州市西湖区', detail: '曙光路 92 号', lat: 30.2686, lng: 120.1298 },
  { name: '浙大玉泉校区', region: '杭州市西湖区', detail: '浙大路 38 号', lat: 30.2636, lng: 120.1266 },
  { name: '武林广场', region: '杭州市拱墅区', detail: '武林广场 1 号', lat: 30.2747, lng: 120.1652 },
  { name: '城西银泰城', region: '杭州市西湖区', detail: '丰潭路 380 号', lat: 30.2801, lng: 120.1086 },
  { name: '杭州东站', region: '杭州市上城区', detail: '天城路 1 号', lat: 30.2907, lng: 120.2129 },
  { name: '断桥残雪', region: '杭州市西湖区', detail: '北山街断桥', lat: 30.2591, lng: 120.1498 },
];

const ORDER_STATUS_TEXT = {
  pending_payment: '待支付',
  paid: '等待商家接单',
  accepted: '商家已接单',
  preparing: '商家备餐中',
  delivering: '骑手配送中',
  delivered: '已送达',
  cancelled: '已取消',
};

const ORDER_RANK = {
  pending_payment: 0,
  paid: 1,
  accepted: 2,
  preparing: 3,
  delivering: 4,
  delivered: 5,
  cancelled: 9,
};

const PAY_METHOD_TEXT = { wechat: '微信支付', alipay: '支付宝', balance: '余额支付' };

const DEFAULT_LOCATION = { lat: 30.2741, lng: 120.1551 };

function round2(num) {
  return Math.round(Number(num) * 100) / 100;
}

function round6(num) {
  return Math.round(Number(num) * 1000000) / 1000000;
}

function haversine(lat1, lng1, lat2, lng2) {
  const toRad = function (deg) {
    return (deg * Math.PI) / 180;
  };
  const earthRadius = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findMerchant(id) {
  return state.merchants.find(function (merchant) {
    return merchant.id === id;
  }) || null;
}

function findDish(id) {
  return state.dishes.find(function (dish) {
    return dish.id === id;
  }) || null;
}

function dishesOf(merchantId) {
  return state.dishes.filter(function (dish) {
    return dish.merchantId === merchantId;
  });
}

function merchantDto(merchant, lat, lng) {
  const distance = haversine(lat, lng, merchant.lat, merchant.lng);
  const dishes = dishesOf(merchant.id);
  return {
    id: merchant.id,
    name: merchant.name,
    category: merchant.category,
    emoji: merchant.emoji,
    cover: merchant.cover,
    rating: merchant.rating,
    monthlySales: merchant.monthlySales,
    deliveryFee: merchant.deliveryFee,
    minOrder: merchant.minOrder,
    packingFee: merchant.packingFee,
    notice: merchant.notice,
    promotions: merchant.promotions || [],
    tags: merchant.tags || [],
    isOpen: merchant.isOpen !== false,
    lat: merchant.lat,
    lng: merchant.lng,
    distance: round2(distance),
    etaMinutes: Math.max(10, Math.round(merchant.baseMinutes + distance * 4)),
    dishCount: dishes.length,
    signatureDishes: dishes
      .filter(function (dish) {
        return dish.signature;
      })
      .slice(0, 3)
      .map(function (dish) {
        return { id: dish.id, name: dish.name, price: dish.price, emoji: dish.emoji };
      }),
  };
}

function dishDto(dish) {
  return {
    id: dish.id,
    merchantId: dish.merchantId,
    name: dish.name,
    desc: dish.desc,
    price: dish.price,
    emoji: dish.emoji,
    group: dish.group,
    monthlySales: dish.monthlySales,
    signature: Boolean(dish.signature),
  };
}

function orderAmounts(merchant, items) {
  const itemsTotal = round2(
    items.reduce(function (sum, item) {
      return sum + item.price * item.qty;
    }, 0)
  );
  const packingFee = round2(merchant.packingFee || 0);
  const deliveryFee = round2(merchant.deliveryFee || 0);
  const matched = (merchant.promotions || [])
    .filter(function (promotion) {
      return itemsTotal >= promotion.threshold;
    })
    .sort(function (a, b) {
      return b.reduce - a.reduce;
    })[0];
  const discount = matched ? matched.reduce : 0;
  return {
    itemsTotal: itemsTotal,
    packingFee: packingFee,
    deliveryFee: deliveryFee,
    discount: discount,
    total: round2(Math.max(0, itemsTotal + packingFee + deliveryFee - discount)),
    promotionText: matched ? '满 ' + matched.threshold + ' 减 ' + matched.reduce : '',
  };
}

/* 演示加速：支付后 12s 接单、24s 备餐、52s 配送、82s 送达 */
function orderSteps() {
  return [
    { status: 'accepted', at: 12000, label: '商家已接单' },
    { status: 'preparing', at: 24000, label: '商家正在备餐' },
    { status: 'delivering', at: 52000, label: '骑手已取餐，正在配送' },
    { status: 'delivered', at: 82000, label: '订单已送达，请及时取餐' },
  ];
}

function advanceOrder(order) {
  if (!order.paidAt) return order;
  const paidAt = new Date(order.paidAt).getTime();
  const elapsed = Date.now() - paidAt;
  let changed = false;
  orderSteps().forEach(function (step) {
    if (elapsed >= step.at && ORDER_RANK[order.status] < ORDER_RANK[step.status]) {
      const at = new Date(paidAt + step.at).toISOString();
      order.status = step.status;
      order[step.status + 'At'] = at;
      order.timeline.push({ status: step.status, label: step.label, at: at });
      changed = true;
    }
  });
  if (changed) {
    order.updatedAt = lib.nowIso();
    persist();
  }
  return order;
}

function riderPosition(order) {
  const merchant = findMerchant(order.merchantId);
  const address = order.address;
  if (!merchant || !address) return null;
  if (order.status === 'delivered') {
    return { lat: address.lat, lng: address.lng, progress: 1 };
  }
  if (order.status !== 'delivering') return null;
  const start = new Date(order.deliveringAt || order.paidAt).getTime();
  const end = new Date(order.deliveredAt || start + 30000).getTime();
  const ratio = Math.min(1, Math.max(0, (Date.now() - start) / Math.max(1, end - start)));
  const fromLat = merchant.lat;
  const fromLng = merchant.lng;
  const toLat = address.lat || fromLat;
  const toLng = address.lng || fromLng;
  return {
    lat: round6(fromLat + (toLat - fromLat) * ratio),
    lng: round6(fromLng + (toLng - fromLng) * ratio),
    progress: round2(ratio),
  };
}

function formatDistance(meters) {
  const value = Math.max(0, Math.round(Number(meters) || 0));
  if (value >= 1000) return (value / 1000).toFixed(1).replace(/\.0$/, '') + ' 公里';
  return value + ' 米';
}

function riderTracking(order) {
  const merchant = findMerchant(order.merchantId);
  const address = order.address;
  if (!merchant || !address) return null;
  const baseMeters = Math.round(haversine(merchant.lat, merchant.lng, address.lat, address.lng) * 1000);
  let text = '';
  let distanceMeters = null;
  if (order.status === 'pending_payment') {
    text = '等待支付，支付后商家开始接单';
  } else if (order.status === 'paid' || order.status === 'accepted') {
    text = '骑手正在前往「' + merchant.name + '」取餐';
    distanceMeters = baseMeters;
  } else if (order.status === 'preparing') {
    text = '商家正在备餐，骑手已在店外等候';
    distanceMeters = baseMeters;
  } else if (order.status === 'delivering') {
    const position = riderPosition(order);
    const progress = position ? position.progress : 0;
    distanceMeters = Math.max(0, Math.round(baseMeters * (1 - progress)));
    text = distanceMeters > 0 ? '骑手已取餐，距离您还有 ' + formatDistance(distanceMeters) : '骑手即将到达，请准备取餐';
  } else if (order.status === 'delivered') {
    text = '已送达 ' + address.detail;
    distanceMeters = 0;
  } else if (order.status === 'cancelled') {
    text = '订单已取消';
  }
  return {
    text: text,
    distanceMeters: distanceMeters,
    distanceText: distanceMeters === null ? '' : formatDistance(distanceMeters),
    baseDistanceMeters: baseMeters,
    progress: order.status === 'delivered' ? 1 : riderPosition(order) ? riderPosition(order).progress : 0,
    stage: order.status,
  };
}

function orderDto(order) {
  advanceOrder(order);
  const expectedDeliverAt = order.paidAt ? new Date(order.paidAt).getTime() + 82000 : null;
  const etaSeconds =
    order.status === 'delivered' || order.status === 'cancelled'
      ? 0
      : expectedDeliverAt
        ? Math.max(0, Math.ceil((expectedDeliverAt - Date.now()) / 1000))
        : null;
  const merchant = findMerchant(order.merchantId);
  return {
    id: order.id,
    orderNo: order.orderNo,
    merchantId: order.merchantId,
    merchantName: order.merchantName,
    merchant: merchant
      ? {
          id: merchant.id,
          name: merchant.name,
          emoji: merchant.emoji,
          cover: merchant.cover,
          rating: merchant.rating,
          lat: merchant.lat,
          lng: merchant.lng,
        }
      : null,
    items: order.items,
    address: order.address,
    remark: order.remark,
    amounts: order.amounts,
    status: order.status,
    statusText: ORDER_STATUS_TEXT[order.status] || '处理中',
    payMethod: order.payMethod,
    payMethodText: order.payMethod ? PAY_METHOD_TEXT[order.payMethod] : '',
    transactionNo: order.transactionNo || '',
    urgeCount: order.urgeCount || 0,
    rider: order.rider || null,
    riderPosition: riderPosition(order),
    riderTracking: riderTracking(order),
    etaSeconds: etaSeconds,
    createdAt: order.createdAt,
    paidAt: order.paidAt || null,
    acceptedAt: order.acceptedAt || null,
    preparingAt: order.preparingAt || null,
    deliveringAt: order.deliveringAt || null,
    deliveredAt: order.deliveredAt || null,
    cancelledAt: order.cancelledAt || null,
    timeline: order.timeline,
  };
}

function findOrderOfUser(rawId, user) {
  const order = state.orders.find(function (item) {
    return item.id === Number(rawId) && item.userId === user.id;
  });
  if (!order) throw new HttpError(404, '订单不存在');
  return order;
}

function activeOrdersOf(userId, scope) {
  const all = state.orders.filter(function (order) {
    return order.userId === userId;
  });
  let list = all;
  if (scope === 'active') {
    list = all.filter(function (order) {
      return ORDER_RANK[order.status] >= 0 && ORDER_RANK[order.status] <= 4;
    });
  } else if (scope === 'done') {
    list = all.filter(function (order) {
      return order.status === 'delivered' || order.status === 'cancelled';
    });
  }
  list.forEach(function (order) {
    advanceOrder(order);
  });
  return list.sort(function (a, b) {
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
}

/* ---------------------------- 商家接口 ---------------------------- */

route('GET', '/api/merchants', function (ctx) {
  const query = ctx.query;
  const lat = Number(query.lat) || DEFAULT_LOCATION.lat;
  const lng = Number(query.lng) || DEFAULT_LOCATION.lng;
  const keyword = String(query.q || '').trim().toLowerCase();
  const category = String(query.category || '').trim();
  const sort = String(query.sort || 'recommend');

  let list = state.merchants.filter(function (merchant) {
    return merchant.isOpen !== false;
  });
  if (category && category !== '全部') {
    list = list.filter(function (merchant) {
      return merchant.category === category;
    });
  }
  if (keyword) {
    list = list.filter(function (merchant) {
      const haystack = [
        merchant.name,
        merchant.category,
        (merchant.tags || []).join(' '),
        (merchant.notice || ''),
        dishesOf(merchant.id)
          .map(function (dish) {
            return dish.name;
          })
          .join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.indexOf(keyword) !== -1;
    });
  }

  const items = list.map(function (merchant) {
    return merchantDto(merchant, lat, lng);
  });

  if (sort === 'distance') {
    items.sort(function (a, b) {
      return a.distance - b.distance;
    });
  } else if (sort === 'rating') {
    items.sort(function (a, b) {
      return b.rating - a.rating;
    });
  } else if (sort === 'sales') {
    items.sort(function (a, b) {
      return b.monthlySales - a.monthlySales;
    });
  } else {
    items.sort(function (a, b) {
      return b.rating * 100 + b.monthlySales / 60 - b.distance * 6 - (a.rating * 100 + a.monthlySales / 60 - a.distance * 6);
    });
  }

  return { items: items, total: items.length, categories: TAKEOUT_CATEGORIES, location: { lat: lat, lng: lng } };
});

route('GET', '/api/merchants/:id', function (ctx) {
  const merchant = findMerchant(Number(ctx.params.id));
  if (!merchant) throw new HttpError(404, '商家不存在或已停止营业');
  const lat = Number(ctx.query.lat) || DEFAULT_LOCATION.lat;
  const lng = Number(ctx.query.lng) || DEFAULT_LOCATION.lng;
  const dishes = dishesOf(merchant.id).map(dishDto);
  const groups = [];
  dishes.forEach(function (dish) {
    if (groups.indexOf(dish.group) === -1) groups.push(dish.group);
  });
  return {
    merchant: merchantDto(merchant, lat, lng),
    dishes: dishes,
    groups: groups.map(function (group) {
      return {
        name: group,
        dishes: dishes.filter(function (dish) {
          return dish.group === group;
        }),
      };
    }),
    myAddresses: state.addresses
      .filter(function (address) {
        return ctx.user && address.userId === ctx.user.id;
      })
      .sort(function (a, b) {
        return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0);
      }),
  };
});

/* ---------------------------- 地址接口 ---------------------------- */

function normalizeAddress(body) {
  const name = requireText(body.name, '收货人姓名', 1, 12);
  const phone = String(body.phone || '').trim();
  if (!/^1[3-9][0-9]{9}$/.test(phone)) throw new HttpError(400, '请填写正确的 11 位手机号');
  const region = requireText(body.region, '所在区域', 2, 60);
  const detail = requireText(body.detail, '详细地址', 2, 80);
  const label = String(body.label || '家').trim().slice(0, 6) || '家';
  const lat = Number(body.lat) || DEFAULT_LOCATION.lat;
  const lng = Number(body.lng) || DEFAULT_LOCATION.lng;
  return {
    name: name,
    phone: phone,
    region: region,
    detail: detail,
    label: label,
    lat: round6(lat),
    lng: round6(lng),
  };
}

route('GET', '/api/addresses', function (ctx) {
  const items = state.addresses
    .filter(function (address) {
      return address.userId === ctx.user.id;
    })
    .sort(function (a, b) {
      return (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || b.id - a.id;
    });
  return { items: items, total: items.length };
}, { auth: true });

route('POST', '/api/addresses', function (ctx) {
  const fields = normalizeAddress(ctx.body);
  const mine = state.addresses.filter(function (address) {
    return address.userId === ctx.user.id;
  });
  const isDefault = mine.length === 0 || Boolean(ctx.body.isDefault);
  if (isDefault) {
    mine.forEach(function (address) {
      address.isDefault = false;
    });
  }
  const address = Object.assign(
    {
      id: state.meta.addressId + 1,
      userId: ctx.user.id,
      createdAt: lib.nowIso(),
    },
    fields,
    { isDefault: isDefault }
  );
  state.meta.addressId = address.id;
  state.addresses.push(address);
  persist();
  return address;
}, { auth: true });

route('PUT', '/api/addresses/:id', function (ctx) {
  const address = state.addresses.find(function (item) {
    return item.id === Number(ctx.params.id) && item.userId === ctx.user.id;
  });
  if (!address) throw new HttpError(404, '地址不存在');
  const fields = normalizeAddress(Object.assign({}, address, ctx.body));
  Object.assign(address, fields);
  if (ctx.body.isDefault) {
    state.addresses.forEach(function (item) {
      if (item.userId === ctx.user.id) item.isDefault = item.id === address.id;
    });
  }
  persist();
  return address;
}, { auth: true });

route('DELETE', '/api/addresses/:id', function (ctx) {
  const index = state.addresses.findIndex(function (item) {
    return item.id === Number(ctx.params.id) && item.userId === ctx.user.id;
  });
  if (index === -1) throw new HttpError(404, '地址不存在');
  const removed = state.addresses.splice(index, 1)[0];
  if (removed.isDefault) {
    const rest = state.addresses.filter(function (item) {
      return item.userId === ctx.user.id;
    });
    if (rest.length) rest[0].isDefault = true;
  }
  persist();
  return { deleted: removed.id };
}, { auth: true });

/* ---------------------------- 商户端接口 ---------------------------- */

function requireMerchantOwner(ctx) {
  const merchant = state.merchants.find(function (item) {
    return item.ownerId === ctx.user.id;
  });
  if (!merchant) throw new HttpError(403, '当前账号不是商户账号，请使用商户账号登录');
  return merchant;
}

function normalizeDishInput(body, existing) {
  const name = requireText(
    body.name !== undefined ? body.name : existing ? existing.name : '',
    '菜品名称',
    1,
    30
  );
  const desc = String(body.desc !== undefined ? body.desc : existing ? existing.desc : '').slice(0, 80);
  const rawPrice = Number(body.price !== undefined ? body.price : existing ? existing.price : 0);
  const price = round2(Math.min(999, Math.max(0.1, rawPrice || 0)));
  if (!rawPrice) throw new HttpError(400, '请填写正确的价格');
  const group = String(body.group !== undefined ? body.group : existing ? existing.group : '招牌推荐')
    .trim()
    .slice(0, 12) || '招牌推荐';
  const emoji = String(body.emoji || (existing ? existing.emoji : '') || '🍽️').slice(0, 8);
  return { name: name, desc: desc, price: price, group: group, emoji: emoji };
}

route('GET', '/api/locations', function () {
  return { items: LOCATION_POIS };
});

route('GET', '/api/merchant/dashboard', function (ctx) {
  const merchant = requireMerchantOwner(ctx);
  const dishes = dishesOf(merchant.id).map(dishDto);
  const orders = state.orders
    .filter(function (order) {
      return order.merchantId === merchant.id;
    })
    .map(orderDto);
  const revenue = orders
    .filter(function (order) {
      return order.paidAt && order.status !== 'cancelled';
    })
    .reduce(function (sum, order) {
      return sum + order.amounts.total;
    }, 0);
  return {
    merchant: merchantDto(merchant, merchant.lat, merchant.lng),
    dishes: dishes,
    orders: orders,
    stats: {
      orderCount: orders.length,
      dishCount: dishes.length,
      revenue: round2(revenue),
      pendingCount: orders.filter(function (order) {
        return ['paid', 'accepted', 'preparing', 'delivering'].indexOf(order.status) !== -1;
      }).length,
    },
  };
}, { auth: true });

route('POST', '/api/merchant/dishes', function (ctx) {
  const merchant = requireMerchantOwner(ctx);
  const fields = normalizeDishInput(ctx.body, null);
  const dish = Object.assign(
    { id: state.meta.dishId + 1, merchantId: merchant.id, monthlySales: 0, signature: false },
    fields
  );
  state.meta.dishId = dish.id;
  state.dishes.push(dish);
  persist();
  return dishDto(dish);
}, { auth: true });

route('PUT', '/api/merchant/dishes/:id', function (ctx) {
  const merchant = requireMerchantOwner(ctx);
  const dish = state.dishes.find(function (item) {
    return item.id === Number(ctx.params.id) && item.merchantId === merchant.id;
  });
  if (!dish) throw new HttpError(404, '菜品不存在或不属于你的店铺');
  const fields = normalizeDishInput(ctx.body, dish);
  Object.assign(dish, fields);
  persist();
  return dishDto(dish);
}, { auth: true });

route('DELETE', '/api/merchant/dishes/:id', function (ctx) {
  const merchant = requireMerchantOwner(ctx);
  const index = state.dishes.findIndex(function (item) {
    return item.id === Number(ctx.params.id) && item.merchantId === merchant.id;
  });
  if (index === -1) throw new HttpError(404, '菜品不存在或不属于你的店铺');
  state.dishes.splice(index, 1);
  persist();
  return { deleted: Number(ctx.params.id) };
}, { auth: true });

route('PUT', '/api/merchant/profile', function (ctx) {
  const merchant = requireMerchantOwner(ctx);
  const body = ctx.body;
  if (body.name !== undefined) merchant.name = requireText(body.name, '店铺名称', 2, 20);
  if (body.notice !== undefined) merchant.notice = String(body.notice).slice(0, 120);
  if (body.minOrder !== undefined) {
    merchant.minOrder = round2(Math.min(999, Math.max(0, Number(body.minOrder) || 0)));
  }
  if (body.deliveryFee !== undefined) {
    merchant.deliveryFee = round2(Math.min(99, Math.max(0, Number(body.deliveryFee) || 0)));
  }
  if (typeof body.isOpen === 'boolean') merchant.isOpen = body.isOpen;
  persist();
  return merchantDto(merchant, merchant.lat, merchant.lng);
}, { auth: true });

/* 生成一笔演示订单，方便商户在没有任何顾客下单时体验订单接收流程 */
route('POST', '/api/merchant/test-order', function (ctx) {
  const merchant = requireMerchantOwner(ctx);
  const dishes = dishesOf(merchant.id);
  if (!dishes.length) throw new HttpError(400, '请先上架至少一道菜，再生成测试订单');
  const picks = dishes.slice(0, Math.min(2, dishes.length));
  const items = picks.map(function (dish) {
    return { dishId: dish.id, name: dish.name, emoji: dish.emoji, price: dish.price, qty: 1 };
  });
  const amounts = orderAmounts(merchant, items);
  const now = lib.nowIso();
  const seq = (state.meta.orderSeq || 0) + 1;
  state.meta.orderSeq = seq;
  const order = {
    id: state.meta.orderId + 1,
    orderNo: 'XF' + String(Date.now()).slice(-10) + String(seq).padStart(3, '0'),
    userId: 0,
    merchantId: merchant.id,
    merchantName: merchant.name,
    items: items,
    address: {
      name: '测试顾客',
      phone: '138****0000',
      label: '测试',
      region: '杭州市西湖区',
      detail: '演示地址 · 距店铺约 600 米',
      lat: round6(merchant.lat + 0.0035),
      lng: round6(merchant.lng + 0.0042),
    },
    remark: '商户端演示订单',
    amounts: amounts,
    status: 'paid',
    payMethod: 'wechat',
    transactionNo: 'TEST' + String(Date.now()),
    urgeCount: 0,
    rider: { name: '王骑手', phone: '138****6721', avatar: '🛵' },
    createdAt: now,
    paidAt: now,
    updatedAt: now,
    timeline: [
      { status: 'created', label: '测试订单已提交', at: now },
      { status: 'paid', label: '支付成功（微信支付）', at: now },
    ],
  };
  state.meta.orderId = order.id;
  state.orders.unshift(order);
  persist();
  return orderDto(order);
}, { auth: true });

/* ---------------------------- 订单接口 ---------------------------- */

route('POST', '/api/orders', function (ctx) {
  const body = ctx.body;
  const merchant = findMerchant(Number(body.merchantId));
  if (!merchant) throw new HttpError(404, '商家不存在或已停止营业');
  if (merchant.isOpen === false) throw new HttpError(400, '商家正在休息，暂时无法下单');

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) throw new HttpError(400, '购物车还是空的，先选几道菜吧');

  const items = [];
  rawItems.forEach(function (entry) {
    const dish = findDish(Number(entry.dishId));
    if (!dish || dish.merchantId !== merchant.id) throw new HttpError(400, '菜品不存在或已下架');
    const qty = Math.min(20, Math.max(1, parseInt(entry.qty, 10) || 1));
    items.push({ dishId: dish.id, name: dish.name, emoji: dish.emoji, price: dish.price, qty: qty });
  });

  const amounts = orderAmounts(merchant, items);
  if (amounts.itemsTotal < merchant.minOrder) {
    throw new HttpError(400, '还差 ' + round2(merchant.minOrder - amounts.itemsTotal) + ' 元起送');
  }

  const addressId = Number(body.addressId);
  let address = state.addresses.find(function (item) {
    return item.id === addressId && item.userId === ctx.user.id;
  });
  if (!address) {
    const mine = state.addresses.filter(function (item) {
      return item.userId === ctx.user.id;
    });
    address = mine.find(function (item) {
      return item.isDefault;
    }) || mine[0];
  }
  if (!address) throw new HttpError(400, '请先添加收货地址');

  const now = lib.nowIso();
  const seq = (state.meta.orderSeq || 0) + 1;
  state.meta.orderSeq = seq;
  const order = {
    id: state.meta.orderId + 1,
    orderNo: 'XF' + String(Date.now()).slice(-10) + String(seq).padStart(3, '0'),
    userId: ctx.user.id,
    merchantId: merchant.id,
    merchantName: merchant.name,
    items: items,
    address: {
      name: address.name,
      phone: address.phone,
      label: address.label,
      region: address.region,
      detail: address.detail,
      lat: address.lat,
      lng: address.lng,
    },
    remark: String(body.remark || '').slice(0, 100),
    amounts: amounts,
    status: 'pending_payment',
    payMethod: null,
    transactionNo: '',
    urgeCount: 0,
    rider: null,
    createdAt: now,
    updatedAt: now,
    timeline: [{ status: 'created', label: '订单已提交，等待支付', at: now }],
  };
  state.meta.orderId = order.id;
  state.orders.unshift(order);
  persist();
  return orderDto(order);
}, { auth: true });

route('GET', '/api/orders', function (ctx) {
  const scope = String(ctx.query.status || 'all');
  const items = activeOrdersOf(ctx.user.id, scope).map(orderDto);
  return { items: items, total: items.length };
}, { auth: true });

route('GET', '/api/orders/:id', function (ctx) {
  const order = findOrderOfUser(ctx.params.id, ctx.user);
  return orderDto(order);
}, { auth: true });

route('POST', '/api/orders/:id/pay', function (ctx) {
  const order = findOrderOfUser(ctx.params.id, ctx.user);
  if (order.status !== 'pending_payment') throw new HttpError(400, '该订单当前状态无法支付');
  const method = String(ctx.body.payMethod || 'wechat');
  if (['wechat', 'alipay', 'balance'].indexOf(method) === -1) throw new HttpError(400, '暂不支持该支付方式');

  if (method === 'balance') {
    const balance = Number(ctx.user.balance) || 0;
    if (balance < order.amounts.total) throw new HttpError(400, '余额不足，请选择微信或支付宝支付');
    ctx.user.balance = round2(balance - order.amounts.total);
  }

  const now = lib.nowIso();
  order.status = 'paid';
  order.payMethod = method;
  order.paidAt = now;
  order.updatedAt = now;
  order.transactionNo = (method === 'wechat' ? 'WX' : method === 'alipay' ? 'ALI' : 'BAL') + String(Date.now());
  order.rider = { name: '王骑手', phone: '138****6721', avatar: '🛵' };
  order.timeline.push({ status: 'paid', label: '支付成功（' + PAY_METHOD_TEXT[method] + '）', at: now });
  persist();
  return { order: orderDto(order), balance: round2(ctx.user.balance || 0) };
}, { auth: true });

route('POST', '/api/orders/:id/cancel', function (ctx) {
  const order = findOrderOfUser(ctx.params.id, ctx.user);
  if (order.status === 'cancelled') throw new HttpError(400, '订单已取消');
  if (ORDER_RANK[order.status] >= ORDER_RANK.accepted) throw new HttpError(400, '商家已接单，如需取消请联系商家');
  const wasPaid = Boolean(order.paidAt);
  if (wasPaid) {
    ctx.user.balance = round2((Number(ctx.user.balance) || 0) + order.amounts.total);
  }
  const now = lib.nowIso();
  order.status = 'cancelled';
  order.cancelledAt = now;
  order.updatedAt = now;
  order.timeline.push({
    status: 'cancelled',
    label: wasPaid ? '订单已取消，款项已退回余额' : '订单已取消',
    at: now,
  });
  persist();
  return { order: orderDto(order), balance: round2(ctx.user.balance || 0) };
}, { auth: true });

route('POST', '/api/orders/:id/urge', function (ctx) {
  const order = findOrderOfUser(ctx.params.id, ctx.user);
  if (order.status === 'delivered' || order.status === 'cancelled') {
    throw new HttpError(400, '该订单已结束，无需催单');
  }
  order.urgeCount = (order.urgeCount || 0) + 1;
  persist();
  return {
    urgeCount: order.urgeCount,
    message: order.status === 'delivering' ? '已提醒骑手加快配送' : '已提醒商家尽快出餐',
  };
}, { auth: true });

/* ------------------------------------------------------------------ */
/* HTTP 基础设施                                                       */
/* ------------------------------------------------------------------ */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new HttpError(413, '请求内容过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new HttpError(400, '请求内容不是合法的 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthUser(req) {
  const header = req.headers['authorization'] || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(header));
  if (!match) return null;
  const payload = lib.verifyToken(match[1].trim());
  if (!payload) return null;
  return findUserById(payload.uid);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function sendFile(res, filePath, stat) {
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=600',
  };
  if (stat) headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

function serveStatic(req, res, pathname) {
  let relative = pathname;
  try {
    relative = decodeURIComponent(pathname);
  } catch (err) {
    relative = pathname;
  }
  if (relative === '/' || relative === '') relative = '/index.html';

  const normalized = path.normalize(relative).replace(/^([.][.][\\/])+/, '');
  const filePath = path.join(CLIENT_DIR, normalized);
  if (filePath.indexOf(CLIENT_DIR) !== 0) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(res, filePath, stat);
      return;
    }
    if (relative.indexOf('/assets/') === 0) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const indexFile = path.join(CLIENT_DIR, 'index.html');
    fs.stat(indexFile, (indexErr, indexStat) => {
      if (indexErr) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('前端资源缺失');
        return;
      }
      sendFile(res, indexFile, indexStat);
    });
  });
}

async function handleRequest(req, res) {
  let pathname = '/';
  let query = {};
  try {
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
    pathname = url.pathname;
    query = Object.fromEntries(url.searchParams.entries());
  } catch (err) {
    pathname = (req.url || '/').split('?')[0];
  }

  if (pathname.indexOf('/api/') !== 0) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
      return;
    }
    sendJson(res, 405, { ok: false, message: '不支持的请求方法' });
    return;
  }

  const matched = matchRoute(req.method, pathname);
  if (!matched) {
    sendJson(res, 404, { ok: false, message: '接口不存在' });
    return;
  }

  try {
    const user = getAuthUser(req);
    if (matched.route.auth && !user) throw new HttpError(401, '请先登录后再操作');
    const body = ['POST', 'PUT', 'PATCH'].indexOf(req.method) !== -1 ? await readBody(req) : {};
    const data = await matched.route.handler({
      req: req,
      user: user,
      params: matched.params,
      query: query,
      body: body,
    });
    sendJson(res, 200, { ok: true, data: data });
  } catch (err) {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { ok: false, message: err.message });
      return;
    }
    console.error('[xiaofeiwaimai] 接口异常：', err);
    sendJson(res, 500, { ok: false, message: '服务器开小差了，请稍后再试' });
  }
}

loadState();

/* 后台推进进行中的外卖订单（演示加速） */
const orderTicker = setInterval(function () {
  let changed = false;
  state.orders.forEach(function (order) {
    if (['paid', 'accepted', 'preparing', 'delivering'].indexOf(order.status) === -1) return;
    const before = order.status;
    advanceOrder(order);
    if (order.status !== before) changed = true;
  });
  if (changed) persist();
}, 4000);
if (orderTicker.unref) orderTicker.unref();

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('[xiaofeiwaimai] 请求处理失败：', err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, message: '服务器内部错误' });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log('[xiaofeiwaimai] 美食分享社区已启动：http://' + HOST + ':' + PORT);
});

function shutdown() {
  flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
