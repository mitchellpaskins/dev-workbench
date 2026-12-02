import { createContext, useContext } from 'react'
import { products, type ProductId } from '../shared/product'

export const ProductContext = createContext<ProductId>('workbench')
export const useProduct = () => products[useContext(ProductContext)]
