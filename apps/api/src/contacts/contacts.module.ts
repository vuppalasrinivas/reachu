import { Module } from '@nestjs/common';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { SuppressionController } from './suppression.controller';
import { SuppressionService } from './suppression.service';

@Module({
  // ImportsController first: its /contacts/imports routes must win over /contacts/:id.
  controllers: [ImportsController, ContactsController, GroupsController, SuppressionController],
  providers: [ContactsService, GroupsService, ImportsService, SuppressionService],
})
export class ContactsModule {}
