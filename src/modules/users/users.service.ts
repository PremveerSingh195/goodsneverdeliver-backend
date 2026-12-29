import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { getPaginationOffset } from '../../utils/pagination.js';
import type {
  AdminListUsersQuery,
  AdminUpdateUserInput,
  UpdateMyProfileInput,
} from './users.schema.js';
import type { PublicUserProfile } from './users.types.js';

const userProfileSelect = {
  id: true,
  name: true,
  email: true,
  emailVerified: true,
  image: true,
  phone: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export class UsersService {
  async getMyProfile(userId: string): Promise<PublicUserProfile> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: userProfileSelect,
    });
    if (!user) {
      throw new NotFoundError('User profile not found');
    }
    return user;
  }

  async updateMyProfile(userId: string, input: UpdateMyProfileInput): Promise<PublicUserProfile> {
    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundError('User profile not found');
    }

    return prisma.user.update({
      where: { id: userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.image !== undefined ? { image: input.image } : {}),
      },
      select: userProfileSelect,
    });
  }

  async getUserById(userId: string): Promise<PublicUserProfile> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: userProfileSelect,
    });
    if (!user) {
      throw new NotFoundError('User not found');
    }
    return user;
  }

  async listUsers(query: AdminListUsersQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.limit);
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: userProfileSelect,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.user.count({ where }),
    ]);

    return { users, total };
  }

  async adminUpdateUser(
    targetUserId: string,
    actorAdminId: string,
    input: AdminUpdateUserInput,
  ): Promise<PublicUserProfile> {
    if (targetUserId === actorAdminId) {
      if (input.isActive === false) {
        throw new BadRequestError('Administrators cannot deactivate their own account');
      }
      if (input.role && input.role !== 'ADMIN') {
        throw new BadRequestError('Administrators cannot demote their own role');
      }
    }

    const existing = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundError('User not found');
    }

    return prisma.user.update({
      where: { id: targetUserId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.emailVerified !== undefined ? { emailVerified: input.emailVerified } : {}),
      },
      select: userProfileSelect,
    });
  }
}

export const usersService = new UsersService();
