import { User } from './entities/user.entity';
import Roles from './entities/roles.entity';
import UserRoles from './entities/userRoles.entity';
import { UserApiKey } from './entities/user-api-key.entity';

export const usersEntities = [User, UserRoles, Roles, UserApiKey];
