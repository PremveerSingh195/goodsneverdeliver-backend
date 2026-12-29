import { OrderStatus, PaymentStatus } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { decimalToNumber } from '../../utils/money.js';
import { inventoryService } from '../inventory/inventory.service.js';

export class AdminService {
  async getDashboardSummary() {
    const [
      totalUsers,
      activeProducts,
      totalOrders,
      pendingOrders,
      revenueAgg,
      lowStock,
      recentOrders,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.product.count({ where: { status: 'ACTIVE' } }),
      prisma.order.count(),
      prisma.order.count({ where: { status: OrderStatus.PENDING } }),
      prisma.order.aggregate({
        where: { paymentStatus: PaymentStatus.SUCCESS },
        _sum: { totalAmount: true },
      }),
      inventoryService.listLowStockItems(1, 5),
      prisma.order.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          totalAmount: true,
          createdAt: true,
          user: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    return {
      metrics: {
        totalUsers,
        activeProducts,
        totalOrders,
        pendingOrders,
        totalRevenue: decimalToNumber(revenueAgg._sum.totalAmount),
        lowStockCount: lowStock.total,
      },
      lowStockPreview: lowStock.items,
      recentOrders: recentOrders.map((o) => ({
        ...o,
        totalAmount: decimalToNumber(o.totalAmount),
      })),
    };
  }
}

export const adminService = new AdminService();
