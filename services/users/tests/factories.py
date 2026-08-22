import factory
from faker import Faker

fake = Faker()


class UserCreateFactory(factory.Factory):
    class Meta:
        model = dict

    email = factory.LazyFunction(fake.email)
    username = factory.LazyFunction(lambda: fake.user_name()[:20])
    full_name = factory.LazyFunction(fake.name)
    password = "SecurePass123!"
