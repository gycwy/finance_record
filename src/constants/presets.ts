import type {
  AccountPreset,
  CategoryPreset,
  CurrencyCode,
  CurrencyMeta,
  ForeignCurrencyCode,
  MarketCode,
} from '../types/finance';

export const SUPPORTED_CURRENCIES: CurrencyCode[] = ['CNY', 'SGD', 'HKD', 'USD'];

export const FOREIGN_CURRENCIES: ForeignCurrencyCode[] = ['SGD', 'HKD', 'USD'];

export const CURRENCY_META: Record<CurrencyCode, CurrencyMeta> = {
  CNY: { code: 'CNY', name: '人民币', shortName: '人民币', symbol: '¥', badge: 'CNY' },
  SGD: { code: 'SGD', name: '新加坡元', shortName: '新币', symbol: 'S$', badge: 'SGD' },
  HKD: { code: 'HKD', name: '港币', shortName: '港币', symbol: 'HK$', badge: 'HKD' },
  USD: { code: 'USD', name: '美元', shortName: '美元', symbol: 'US$', badge: 'USD' },
};

export const DEFAULT_OFFLINE_RATES: Record<ForeignCurrencyCode, number> = {
  SGD: 5.31,
  HKD: 0.92,
  USD: 7.15,
};

export const MARKET_META: Record<
  MarketCode,
  { label: string; defaultCurrency: CurrencyCode; unitLabel: string }
> = {
  CN: { label: 'A股 / A股基金 / 债券', defaultCurrency: 'CNY', unitLabel: '股/份/张' },
  HK: { label: '港股 / 港股ETF / 债券', defaultCurrency: 'HKD', unitLabel: '股/份' },
  US: { label: '美股 / 美股ETF / 债券', defaultCurrency: 'USD', unitLabel: '股/份' },
  GOLD_CN: { label: '黄金 (克)', defaultCurrency: 'CNY', unitLabel: '克' },
  CASH: { label: '现金 / 货币基金', defaultCurrency: 'CNY', unitLabel: '元' },
};

export const EXPENSE_CATEGORIES: CategoryPreset[] = [
  {
    id: 'food',
    name: '餐饮美食',
    txType: 'EXPENSE',
    iconName: 'Utensils',
    defaultCurrency: 'SGD',
    defaultAccountId: 'icbc_sg',
    defaultInBudget: true,
    quickTags: [
      '吃饭',
      '外卖',
      '吃饭（汉堡）',
      '吃饭（寿司）',
      '瑞幸',
      '咖啡',
      '饮料',
      '买酒',
      '聚餐AA',
      '烧烤',
      '霸王茶姬',
    ],
  },
  {
    id: 'grocery',
    name: '超市生鲜',
    txType: 'EXPENSE',
    iconName: 'ShoppingCart',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: true,
    quickTags: [
      '超市（FP）',
      '超市（SS）',
      '超市（SJK）',
      '超市（CS）',
      '超市（DONKI）',
      '买菜',
      '水果',
      '零食',
      '蛋白棒',
    ],
  },
  {
    id: 'shopping',
    name: '网购数码',
    txType: 'EXPENSE',
    iconName: 'ShoppingBag',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: true,
    quickTags: [
      '拼多多购物',
      '拼多多GST',
      '淘宝购物',
      'Shopee',
      '抖音购物',
      '买衣服',
      '买鞋',
      '耳机',
      '数码外设',
    ],
  },
  {
    id: 'transport',
    name: '交通差旅',
    txType: 'EXPENSE',
    iconName: 'TrainFront',
    defaultCurrency: 'SGD',
    defaultAccountId: 'icbc_sg',
    defaultInBudget: true,
    quickTags: [
      '地铁交通',
      '打车',
      '单车月卡',
      '共享单车',
      '高铁',
      '机票',
      '酒店',
      '门票',
    ],
  },
  {
    id: 'entertainment',
    name: '休闲娱乐',
    txType: 'EXPENSE',
    iconName: 'Gamepad2',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: true,
    quickTags: [
      '无畏契约充值',
      '三角洲充值',
      '永劫无间充值',
      'Steam游戏',
      'KTV/唱歌',
      '网吧',
      '加速器',
      'GPT/AI会员',
      '梯子',
      '电影',
    ],
  },
  {
    id: 'life',
    name: '生活学业',
    txType: 'EXPENSE',
    iconName: 'GraduationCap',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: true,
    quickTags: [
      '流量',
      '话费',
      '查重',
      '打印',
      '考试资料',
      '理发',
      '红包',
      '礼物',
      '医药',
    ],
  },
  {
    id: 'fixed',
    name: '固定大额',
    txType: 'FIXED_LARGE',
    iconName: 'Home',
    defaultCurrency: 'SGD',
    defaultAccountId: 'icbc_sg',
    defaultInBudget: false,
    quickTags: ['房租', '水电', '空调清洗', '学费'],
  },
  {
    id: 'refund_offset',
    name: '收入',
    txType: 'REFUND',
    iconName: 'Wallet',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: true,
    quickTags: [
      '拼多多退款',
      'AA收款',
      '抢红包',
      '二手回血',
      '三角洲租号',
      'B站收益',
      '理财收益',
    ],
  },
  {
    id: 'income_main',
    name: '收入',
    txType: 'INCOME',
    iconName: 'Wallet',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: true,
    quickTags: [
      '拼多多退款',
      'AA收款',
      '抢红包',
      '二手回血',
      '三角洲租号',
      'B站收益',
      '理财收益',
      '生活费',
      '爸爸',
      '妈妈',
      '奖学金',
      '代管资金',
    ],
  },
  {
    id: 'transfer_repay',
    name: '互转还款',
    txType: 'TRANSFER',
    iconName: 'ArrowLeftRight',
    defaultCurrency: 'CNY',
    defaultAccountId: 'wechat_lqt',
    defaultInBudget: false,
    quickTags: ['信用卡还款', '还花呗/白条', '账户互转', 'FP会员卡充值'],
  },
];

export const ACCOUNT_PRESETS: AccountPreset[] = [
  { id: 'wechat_lqt', name: '微信零钱通', defaultCurrency: 'CNY', isCredit: false },
  { id: 'icbc_sg', name: '工行本地卡', defaultCurrency: 'SGD', isCredit: false },
  { id: 'alipay_yeb', name: '支付宝余额宝', defaultCurrency: 'CNY', isCredit: false },
  { id: 'boc_cc', name: '中行信用卡', defaultCurrency: 'SGD', isCredit: true },
  { id: 'uob', name: 'UOB', defaultCurrency: 'SGD', isCredit: false },
  { id: 'hsbc', name: 'HSBC', defaultCurrency: 'SGD', isCredit: false },
  { id: 'huabei', name: '花呗/白条', defaultCurrency: 'CNY', isCredit: true },
  { id: 'icbc_cn', name: '工行国内卡', defaultCurrency: 'CNY', isCredit: false },
  { id: 'abc_cn', name: '农行国内卡', defaultCurrency: 'CNY', isCredit: false },
  { id: 'fp_card', name: 'FP超市卡', defaultCurrency: 'SGD', isCredit: false, isPrepaid: true },
  { id: 'cash_sgd', name: '新币现金', defaultCurrency: 'SGD', isCredit: false },
  { id: 'cash_cny', name: '人民币现金', defaultCurrency: 'CNY', isCredit: false },
];

export const FX_CHANNEL_PRESETS = [
  '工行购汇',
  '中行购汇',
  'UOB',
  'HSBC',
  '券商换汇',
  '支付宝/跨境汇款',
  '线下换汇',
];

export function getCategoryById(id: string): CategoryPreset {
  return EXPENSE_CATEGORIES.find((c) => c.id === id) ?? EXPENSE_CATEGORIES[0];
}

export function getAccountById(id: string): AccountPreset {
  return ACCOUNT_PRESETS.find((a) => a.id === id) ?? ACCOUNT_PRESETS[0];
}
