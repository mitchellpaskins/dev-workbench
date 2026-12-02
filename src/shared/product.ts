export const products = {
  workbench: { name: 'Workbench', mark: 'W', appId: 'com.devworkbench.workbench', asana: true, sharedCodex: true },
  study: { name: 'The Study', mark: 'S', appId: 'com.devworkbench.study', asana: false, sharedCodex: false }
} as const

export type ProductId = keyof typeof products
