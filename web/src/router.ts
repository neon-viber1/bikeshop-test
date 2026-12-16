import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'
import CustomersView from './views/CustomersView.vue'
import WorkshopView from './views/WorkshopView.vue'
import PartsView from './views/PartsView.vue'
import RepairView from './views/RepairView.vue'
import QuoteView from './views/QuoteView.vue'

export const routes = [
  { path: '/', component: HomeView },
  { path: '/customers', component: CustomersView },
  { path: '/workshop', component: WorkshopView },
  { path: '/parts', component: PartsView },
  { path: '/repairs/:id', component: RepairView },
  // the customer's link: no navigation to the workshop pages
  { path: '/quote/:code', component: QuoteView, meta: { public: true } },
]

export function makeRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}

export default makeRouter()
