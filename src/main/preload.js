const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('api', {
  menu: {
    list: invoke('menu:list'),
    listAll: invoke('menu:listAll'),
    add: invoke('menu:add'),
    update: invoke('menu:update'),
    suggestTamil: invoke('menu:suggestTamil'),
    setActive: invoke('menu:setActive'),
    importBundled: invoke('menu:importBundled'),
    nextSerialNo: invoke('menu:nextSerialNo'),
    findBySerial: invoke('menu:findBySerial'),
    getPriceHistory: invoke('menu:getPriceHistory'),
    pickImage: invoke('menu:pickImage'),
    listStockOuts: invoke('menu:listStockOuts'),
    setStockOut: invoke('menu:setStockOut'),
  },
  category: {
    list: invoke('category:list'),
    listAll: invoke('category:listAll'),
    add: invoke('category:add'),
    update: invoke('category:update'),
    delete: invoke('category:delete'),
  },
  order: {
    create: invoke('order:create'),
    nextBillNumber: invoke('order:nextBillNumber'),
    print: invoke('order:print'),
    submitAndPrint: invoke('order:submitAndPrint'),
    void: invoke('order:void'),
    unvoid: invoke('order:unvoid'),
  },
  bills: {
    list: invoke('bills:list'),
    get: invoke('bills:get'),
  },
  cash: {
    getDay: invoke('cash:getDay'),
    saveOpening: invoke('cash:saveOpening'),
    close: invoke('cash:close'),
    edit: invoke('cash:edit'),
    saveDayClosing: invoke('cash:saveDayClosing'),
    listEdits: invoke('cash:listEdits'),
  },
  settings: {
    get: invoke('settings:get'),
    update: invoke('settings:update'),
    testPrinter: invoke('printer:testConnection'),
    diagnostics: invoke('settings:diagnostics'),
    salesHistoryCounts: invoke('settings:salesHistoryCounts'),
    clearSalesHistory: invoke('settings:clearSalesHistory'),
  },
  reports: {
    itemSales: invoke('reports:itemSales'),
    revenue: invoke('reports:revenue'),
    unpaidSummary: invoke('reports:unpaidSummary'),
    exportExcel: invoke('reports:exportExcel'),
  },
  auth: {
    login: invoke('auth:login'),
    logout: invoke('auth:logout'),
    currentRole: invoke('auth:currentRole'),
    changePassword: invoke('auth:changePassword'),
  },
});
