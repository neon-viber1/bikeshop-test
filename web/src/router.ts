import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'
import CustomersView from './views/CustomersView.vue'
import WorkshopView from './views/WorkshopView.vue'
import PartsView from './views/PartsView.vue'
import RepairView from './views/RepairView.vue'

export const routes = [
  { path: '/', component: HomeView },
  { path: '/customers', component: CustomersView },
  { path: '/workshop', component: WorkshopView },
  { path: '/parts', component: PartsView },
  { path: '/repairs/:id', component: RepairView },
]

export function makeRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}

export default makeRouter()
