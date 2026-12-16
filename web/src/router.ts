import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'
import CustomersView from './views/CustomersView.vue'
import WorkshopView from './views/WorkshopView.vue'
import PartsView from './views/PartsView.vue'

export const routes = [
  { path: '/', component: HomeView },
  { path: '/customers', component: CustomersView },
  { path: '/workshop', component: WorkshopView },
  { path: '/parts', component: PartsView },
]

export function makeRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}

export default makeRouter()
